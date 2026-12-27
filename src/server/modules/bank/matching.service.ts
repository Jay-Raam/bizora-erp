import "server-only"
import { randomUUID } from "node:crypto"
import { and, eq, inArray, sql, type SQL } from "drizzle-orm"
import type { BankEntryValues, BankMatchValues } from "@/shared/bank/bank.schema"
import { addDays, type IsoDate } from "@/shared/dates"
import { formatMoney, sum, type Paise } from "@/shared/money"
import {
  accounts,
  bankLines,
  bankMatchEntries,
  bankMatches,
  journalLines,
  journals,
  users,
} from "../../db/schema"
import { outerColumn } from "../../db/outer-column"
import { AppError, isUniqueViolation, notFound } from "../../errors"
import {
  contains,
  MAX_PAGE_SIZE,
  pageAfter,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"
import { saveJournal, submitJournal } from "../journals/journals.service"
import { toSafeNumber } from "../ledger/balances.service"
import {
  daysToSearch,
  openingOf,
  suggestMatches,
  type SuggestionReason,
} from "./bank.rules"
import { findBankAccount, findEnds, lockLines } from "./statements.service"
import { nameOrLeft } from "../team/person-name"

export type BankLineRow = {
  id: string
  date: IsoDate
  description: string
  reference: string
  amount: Paise
  /** The journal somebody wrote for it that is not posted yet. */
  waitingJournalId: string | null
}

export type BookEntryRow = {
  /** The entry and the number of its line, joined with "|". */
  id: string
  entryId: string
  lineNumber: number
  date: IsoDate
  number: string
  memo: string
  branch: string
  reference: string
  /** Above zero for money that came in. */
  amount: Paise
  /** The page of what caused it, without the organisation and branch. */
  link: string | null
}

// ---------- How the two sides compare ----------

export type BankOverview = {
  /** The last day the bank told us about, or the day that was asked for. */
  day: IsoDate
  firstDay: IsoDate
  atBank: Paise
  inBooks: Paise
  onlyBank: { count: number; amount: Paise }
  onlyBooks: { count: number; amount: Paise }
  /** What the two already differed by before the first statement. */
  before: Paise
}

/**
 * Explains the difference between the bank and the books on one day. These always add up:
 * books - only in the books + only at the bank + before = bank.
 *
 * A match counts from the day its last part happened, so an old day looks as it did then.
 */
export async function compareWithBank(
  workspace: Workspace,
  accountId: string,
  onDay: IsoDate | null
): Promise<BankOverview | null> {
  const { tx, access } = workspace
  await findBankAccount(workspace, accountId)
  const ends = await findEnds(workspace, accountId)
  if (!ends) return null
  const orgId = access.organisation.id
  const firstDay = ends.first.date
  const day = onDay ?? ends.last.date
  if (day < firstDay) return null
  const { rows } = await tx.execute<Record<string, string>>(sql`
    with bank as (
      select l.amount, m.complete_on is null or m.complete_on > ${day} as open
      from bank_lines l left join bank_matches m on m.id = l.match_id
      where l.org_id = ${orgId} and l.account_id = ${accountId} and l.date <= ${day}
    ), books as (
      select l.debit - l.credit as amount, l.date < ${firstDay} as early,
             m.complete_on is null or m.complete_on > ${day} as open
      from journal_lines l
      left join bank_match_entries e on e.entry_id = l.entry_id and e.line_number = l.line_number
      left join bank_matches m on m.id = e.match_id
      where l.org_id = ${orgId} and l.account_id = ${accountId} and l.date <= ${day}
    )
    select (select coalesce(sum(amount), 0)::text from bank) as moved,
           (select coalesce(sum(amount), 0)::text from bank where open) as "onlyBank",
           (select count(*)::text from bank where open) as "onlyBankCount",
           (select coalesce(sum(amount), 0)::text from books) as "inBooks",
           (select coalesce(sum(amount), 0)::text from books where open and not early) as "onlyBooks",
           (select count(*)::text from books where open and not early) as "onlyBooksCount",
           (select coalesce(sum(amount), 0)::text from books where open and early) as early`)
  const figure = (name: string) => toSafeNumber(rows[0][name])
  const opening = openingOf(ends.first)
  return {
    day,
    firstDay,
    atBank: opening + figure("moved"),
    inBooks: figure("inBooks"),
    onlyBank: { count: figure("onlyBankCount"), amount: figure("onlyBank") },
    onlyBooks: { count: figure("onlyBooksCount"), amount: figure("onlyBooks") },
    before: opening - figure("early"),
  }
}

/** Everything that was still open on a day, for the printed statement. Newest thousand of each. */
export async function listOpenOn(
  { tx, access }: Workspace,
  accountId: string,
  { day, firstDay }: Pick<BankOverview, "day" | "firstDay">
) {
  const orgId = access.organisation.id
  const isOpen = sql`(m.complete_on is null or m.complete_on > ${day})`
  const { rows: ofBank } = await tx.execute<{
    date: string
    text: string
    amount: string
  }>(sql`
    select l.date::text as date, l.description as text, l.amount::text as amount
    from bank_lines l left join bank_matches m on m.id = l.match_id
    where l.org_id = ${orgId} and l.account_id = ${accountId} and l.date <= ${day} and ${isOpen}
    order by l.position desc limit 1000`)
  const { rows: ofBooks } = await tx.execute<{
    date: string
    text: string
    amount: string
  }>(sql`
    select l.date::text as date, e.memo || ', ' || e.number as text, (l.debit - l.credit)::text as amount
    from journal_lines l
    join journal_entries e on e.id = l.entry_id
    left join bank_match_entries x on x.entry_id = l.entry_id and x.line_number = l.line_number
    left join bank_matches m on m.id = x.match_id
    where l.org_id = ${orgId} and l.account_id = ${accountId}
      and l.date between ${firstDay} and ${day} and ${isOpen}
    order by l.date desc, l.entry_id desc, l.line_number limit 1000`)
  return { ofBank: ofBank.map(readEntry), ofBooks: ofBooks.map(readEntry) }
}

// ---------- What is still open ----------

type LineSort = "date" | "amount"
const LINE_SORT: Record<LineSort, SortColumn> = {
  date: { column: bankLines.position, type: "bigint" },
  amount: { column: bankLines.amount, type: "bigint" },
}

/** Lines of the bank that nothing in the books goes with yet, oldest first. */
export async function listOpenLines(
  { tx, access }: Workspace,
  { accountId, ...request }: PageRequest<LineSort> & { accountId: string }
) {
  const page = pageAfter(request, LINE_SORT, bankLines.id, {
    field: "date",
    descending: false,
  })
  const filter = and(
    eq(bankLines.orgId, access.organisation.id),
    eq(bankLines.accountId, accountId),
    sql`${bankLines.matchId} is null`,
    request.search?.trim()
      ? sql`(${contains(bankLines.description, request.search)} or ${contains(bankLines.reference, request.search)} or ${contains(sql`(abs(${bankLines.amount}) / 100.0)::numeric(20, 2)::text`, request.search.replace(/[,₹]/g, ""))})`
      : undefined
  )
  const rows = await tx
    .select({
      id: bankLines.id,
      date: bankLines.date,
      description: bankLines.description,
      reference: bankLines.reference,
      amount: bankLines.amount,
      waitingJournalId: sql<string | null>`(select ${journals.id} from ${journals}
        where ${journals.orgId} = ${outerColumn(bankLines.orgId)} and ${journals.id} = ${outerColumn(bankLines.journalId)}
          and ${journals.status} in ('draft', 'approval'))`,
      sortValue: page.sortValue,
    })
    .from(bankLines)
    .where(and(filter, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return page.finish(rows, await tx.$count(bankLines, filter))
}

type RawEntry = Omit<BookEntryRow, "amount"> & {
  amount: string
  journalId: string | null
  reversesId: string | null
}
/** The entries of one account, with what caused them. Add conditions about `l`, `e` and `p`. */
const entriesOf = (orgId: string, where: SQL) => sql`
  select l.entry_id || '|' || l.line_number as id, l.entry_id as "entryId", l.line_number as "lineNumber",
         l.date::text as date, e.number, e.memo, b.name as branch, coalesce(p.reference, '') as reference,
         (l.debit - l.credit)::text as amount, e.reverses_id as "reversesId",
         case when e.source_type = 'journal' then e.source_id end as "journalId",
         case e.source_type
           when 'journal' then '/accounting/journals/' || e.source_id
           when 'receipt' then '/sales/receipts/' || e.source_id
           when 'payment' then '/purchases/payments/' || e.source_id end as link,
         m.match_id as "matchId"
  from journal_lines l
  join journal_entries e on e.id = l.entry_id
  join branches b on b.id = l.branch_id
  left join payments p on p.org_id = e.org_id and p.id = e.source_id
  left join bank_match_entries m on m.entry_id = l.entry_id and m.line_number = l.line_number
  where l.org_id = ${orgId} and ${where}`

const readEntry = <Row extends { amount: string }>(row: Row) => ({
  ...row,
  amount: toSafeNumber(row.amount),
})

/**
 * Entries of the books that are not at the bank yet. Those that fit an amount come first. Usually
 * only the days of the statements are shown.
 */
export async function listOpenEntries(
  workspace: Workspace,
  request: {
    accountId: string
    first?: number | null
    search?: string | null
    fits?: Paise | null
    everyDay?: boolean | null
  }
): Promise<{ rows: BookEntryRow[]; total: number }> {
  const { tx, access } = workspace
  const { accountId, fits, everyDay } = request
  const ends = await findEnds(workspace, accountId)
  if (!ends) return { rows: [], total: 0 }
  const search = request.search?.trim()
  const where = and(
    sql`l.account_id = ${accountId} and m.entry_id is null`,
    everyDay ? undefined : sql`l.date between ${ends.first.date} and ${ends.last.date}`,
    search
      ? sql`(${contains(sql`e.memo`, search)} or ${contains(sql`e.number`, search)} or ${contains(sql`p.reference`, search)} or ${contains(sql`((l.debit + l.credit) / 100.0)::numeric(20, 2)::text`, search.replace(/[,₹]/g, ""))})`
      : undefined
  )!
  const size = Math.min(Math.max(request.first ?? 25, 1), MAX_PAGE_SIZE)
  const all = entriesOf(access.organisation.id, where)
  const { rows } = await tx.execute<RawEntry & { total: number }>(sql`
    select o.*, count(*) over ()::int as total from (${all}) o
    order by ${fits ? sql`o.amount::bigint = ${fits} desc,` : sql``} o.date, o."entryId", o."lineNumber"
    limit ${size}`)
  return { rows: rows.map(readEntry), total: rows[0]?.total ?? 0 }
}

/** So many of the oldest open lines are compared at once. The rest follows when these are done. */
const LINES_TO_COMPARE = 2000
const ENTRIES_TO_COMPARE = 5000
const SUGGESTIONS_AT_ONCE = 50

export type SuggestionRow = {
  reason: SuggestionReason
  lines: BankLineRow[]
  entries: BookEntryRow[]
}

export async function findSuggestions(
  workspace: Workspace,
  accountId: string
): Promise<{ rows: SuggestionRow[]; total: number }> {
  const { tx, access } = workspace
  const orgId = access.organisation.id
  const lines = await tx
    .select({
      id: bankLines.id,
      date: bankLines.date,
      description: bankLines.description,
      reference: bankLines.reference,
      amount: bankLines.amount,
      journalId: bankLines.journalId,
    })
    .from(bankLines)
    .where(
      and(
        eq(bankLines.orgId, orgId),
        eq(bankLines.accountId, accountId),
        sql`${bankLines.matchId} is null`
      )
    )
    .orderBy(bankLines.position)
    .limit(LINES_TO_COMPARE)
  const ends = await findEnds(workspace, accountId)
  if (!ends) return { rows: [], total: 0 }
  const days = lines.map((line) => line.date).sort()
  const from = addDays(days[0] ?? ends.first.date, -daysToSearch.before)
  const to = addDays(days.at(-1) ?? ends.last.date, daysToSearch.after)
  const { rows } = await tx.execute<RawEntry>(sql`
    ${entriesOf(orgId, sql`l.account_id = ${accountId} and m.entry_id is null and l.date between ${from} and ${to}`)}
    order by l.date, l.entry_id, l.line_number limit ${ENTRIES_TO_COMPARE}`)
  const entries = rows.map(readEntry)

  const found = suggestMatches(
    lines.map((line) => ({ ...line, text: `${line.description} ${line.reference}` })),
    entries
  )
  const lineById = new Map(lines.map((line) => [line.id, line]))
  const entryById = new Map(entries.map((entry) => [entry.id, entry]))
  return {
    total: found.length,
    rows: found.slice(0, SUGGESTIONS_AT_ONCE).map(({ lineIds, entryIds, reason }) => ({
      reason,
      lines: lineIds.map((id) => ({ ...lineById.get(id)!, waitingJournalId: null })),
      entries: entryIds.map((id) => entryById.get(id)!),
    })),
  }
}

// ---------- Matching ----------

const someoneWasFaster = () =>
  new AppError(
    "CONFLICT",
    "Something you chose was matched or removed in the meantime. Look again and choose once more."
  )

/** Puts lines of the bank and entries of the books together. All of them, or none. */
export async function matchLines(
  workspace: Workspace,
  accountId: string,
  groups: BankMatchValues[]
): Promise<void> {
  const { tx, access } = workspace
  const orgId = access.organisation.id
  const account = await findBankAccount(workspace, accountId)
  const lineIds = groups.flatMap((group) => group.lineIds)
  const entryIds = groups.flatMap((group) => group.entries.map((entry) => entry.entryId))
  const keyOf = (entry: { entryId: string; lineNumber: number }) =>
    `${entry.entryId}|${entry.lineNumber}`

  const lines = lineIds.length
    ? await tx
        .select({ id: bankLines.id, date: bankLines.date, amount: bankLines.amount })
        .from(bankLines)
        .where(
          and(
            eq(bankLines.orgId, orgId),
            eq(bankLines.accountId, accountId),
            inArray(bankLines.id, lineIds),
            sql`${bankLines.matchId} is null`
          )
        )
        .orderBy(bankLines.id)
        .for("update")
    : []
  const entries = entryIds.length
    ? await tx
        .select({
          entryId: journalLines.entryId,
          lineNumber: journalLines.lineNumber,
          date: journalLines.date,
          amount: sql`${journalLines.debit} - ${journalLines.credit}`.mapWith(Number),
        })
        .from(journalLines)
        .where(
          and(
            eq(journalLines.orgId, orgId),
            eq(journalLines.accountId, accountId),
            inArray(journalLines.entryId, entryIds)
          )
        )
    : []
  const lineById = new Map(lines.map((line) => [line.id, line]))
  const entryByKey = new Map(entries.map((entry) => [keyOf(entry), entry]))

  const matches = groups.map((group) => {
    const ofBank = group.lineIds.map((id) => lineById.get(id))
    const ofBooks = group.entries.map((entry) => entryByKey.get(keyOf(entry)))
    if ([...ofBank, ...ofBooks].includes(undefined)) throw someoneWasFaster()
    const difference =
      sum(ofBank.map((line) => line!.amount)) - sum(ofBooks.map((entry) => entry!.amount))
    if (difference !== 0)
      throw new AppError(
        "INVALID",
        `The two sides differ by ${formatMoney(Math.abs(difference))}.`
      )
    const days = [...ofBank, ...ofBooks].map((part) => part!.date).sort()
    return { id: randomUUID(), completeOn: days[days.length - 1], ...group }
  })

  await tx.insert(bankMatches).values(
    matches.map(({ id, completeOn }) => ({
      id,
      orgId,
      accountId,
      completeOn,
      matchedBy: access.user.id,
    }))
  )
  const pairs = matches.flatMap(({ id, lineIds }) =>
    lineIds.map((lineId) => [lineId, id])
  )
  if (new Set(lineIds).size !== lineIds.length) throw someoneWasFaster()
  if (pairs.length > 0)
    await tx.execute(sql`
      update bank_lines l set match_id = v.match_id
      from unnest(${sql.param(pairs.map(([id]) => id))}::uuid[], ${sql.param(pairs.map(([, id]) => id))}::uuid[]) as v (id, match_id)
      where l.org_id = ${orgId} and l.id = v.id`)
  const used = matches.flatMap(({ id, entries }) =>
    entries.map((entry) => ({ ...entry, orgId, matchId: id }))
  )
  try {
    if (used.length > 0) await tx.insert(bankMatchEntries).values(used)
  } catch (error) {
    if (isUniqueViolation(error)) throw someoneWasFaster()
    throw error
  }
  const moved = sum(lines.map((line) => Math.abs(line.amount)))
  await recordHistory(workspace, {
    action: "bank.matched",
    entityType: "bankMatch",
    entityId: matches.length === 1 ? matches[0].id : undefined,
    label: account.name,
    changes: [
      { field: "Bank lines", before: null, after: String(lineIds.length) },
      { field: "Entries", before: null, after: String(entryIds.length) },
      { field: "Moved at the bank", before: null, after: formatMoney(moved) },
    ],
  })
}

/** Takes a match apart. Both sides are open again, and the books stay as they are. */
export async function undoMatch(workspace: Workspace, id: string): Promise<void> {
  const { tx, access } = workspace
  const mine = and(eq(bankMatches.orgId, access.organisation.id), eq(bankMatches.id, id))
  const [match] = await tx
    .select({ account: accounts.name, accountId: bankMatches.accountId })
    .from(bankMatches)
    .innerJoin(accounts, eq(accounts.id, bankMatches.accountId))
    .where(mine)
  if (!match) throw notFound("The match")
  await lockLines(workspace, match.accountId)
  const freed = await tx
    .update(bankLines)
    .set({ matchId: null })
    .where(and(eq(bankLines.orgId, access.organisation.id), eq(bankLines.matchId, id)))
    .returning({ amount: bankLines.amount })
  const removed = await tx
    .delete(bankMatches)
    .where(mine)
    .returning({ id: bankMatches.id })
  if (removed.length === 0) throw notFound("The match")
  await recordHistory(workspace, {
    action: "bank.unmatched",
    entityType: "bankMatch",
    entityId: id,
    label: match.account,
    changes: [
      {
        field: "Moved at the bank",
        before: formatMoney(sum(freed.map((line) => Math.abs(line.amount)))),
        after: null,
      },
    ],
  })
}

type MatchSort = "date"
const MATCH_SORT: Record<MatchSort, SortColumn> = {
  date: { column: bankMatches.completeOn, type: "date" },
}

export type MatchRow = {
  id: string
  completeOn: IsoDate
  matchedBy: string
  matchedAt: Date
  lines: BankLineRow[]
  entries: BookEntryRow[]
}

export async function listMatches(
  { tx, access }: Workspace,
  { accountId, ...request }: PageRequest<MatchSort> & { accountId: string }
) {
  const orgId = access.organisation.id
  const page = pageAfter(request, MATCH_SORT, bankMatches.id, {
    field: "date",
    descending: true,
  })
  const search = request.search?.trim()
  const matchId = outerColumn(bankMatches.id)
  const filter = and(
    eq(bankMatches.orgId, orgId),
    eq(bankMatches.accountId, accountId),
    search
      ? sql`(exists (select 1 from bank_lines l where l.org_id = ${orgId} and l.match_id = ${matchId}
              and (${contains(sql`l.description`, search)} or ${contains(sql`l.reference`, search)}))
          or exists (select 1 from bank_match_entries m join journal_entries e on e.id = m.entry_id
              where m.org_id = ${orgId} and m.match_id = ${matchId}
              and (${contains(sql`e.memo`, search)} or ${contains(sql`e.number`, search)})))`
      : undefined
  )
  const rows = await tx
    .select({
      id: bankMatches.id,
      completeOn: bankMatches.completeOn,
      matchedBy: nameOrLeft,
      matchedAt: bankMatches.matchedAt,
      sortValue: page.sortValue,
    })
    .from(bankMatches)
    .leftJoin(users, eq(users.id, bankMatches.matchedBy))
    .where(and(filter, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  const found = page.finish(rows, await tx.$count(bankMatches, filter))
  const ids = found.rows.map((row) => row.id)
  if (ids.length === 0) return { ...found, rows: [] }

  const lines = await tx
    .select()
    .from(bankLines)
    .where(and(eq(bankLines.orgId, orgId), inArray(bankLines.matchId, ids)))
    .orderBy(bankLines.position)
  const { rows: entries } = await tx.execute<RawEntry & { matchId: string }>(sql`
    ${entriesOf(
      orgId,
      sql`m.match_id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `
      )})`
    )} order by l.date, l.entry_id, l.line_number`)
  return {
    ...found,
    rows: found.rows.map((match) => ({
      ...match,
      lines: lines
        .filter((line) => line.matchId === match.id)
        .map((line) => ({ ...line, waitingJournalId: null })),
      entries: entries.filter((entry) => entry.matchId === match.id).map(readEntry),
    })),
  }
}

// ---------- What only the bank knows ----------

/**
 * Writes a journal for a line the books do not have, such as interest or a charge, and matches it.
 * When the journal needs approval first, the line waits and is suggested once it is posted.
 */
export async function writeEntry(
  workspace: Workspace,
  bankAccountId: string,
  lineId: string,
  values: BankEntryValues
): Promise<"matched" | "approval"> {
  const { tx, access } = workspace
  const orgId = access.organisation.id
  await findBankAccount(workspace, bankAccountId)
  if (values.accountId === bankAccountId)
    throw new AppError("INVALID", "Choose another account than the bank's.", "accountId")
  const [line] = await tx
    .select()
    .from(bankLines)
    .where(
      and(
        eq(bankLines.orgId, orgId),
        eq(bankLines.accountId, bankAccountId),
        eq(bankLines.id, lineId)
      )
    )
    .for("update")
  if (!line || line.matchId) throw someoneWasFaster()
  if (line.journalId) {
    const [written] = await tx
      .select({ status: journals.status })
      .from(journals)
      .where(and(eq(journals.orgId, orgId), eq(journals.id, line.journalId)))
    if (written?.status !== "discarded")
      throw new AppError("CONFLICT", "A journal was already written for this line.")
  }

  const amount = Math.abs(line.amount)
  const [received, paid] = line.amount > 0 ? [amount, 0] : [0, amount]
  const journalId = await saveJournal(workspace, null, {
    branchId: values.branchId,
    date: values.date,
    memo: values.memo,
    lines: [
      { accountId: bankAccountId, debit: received, credit: paid, note: "" },
      { accountId: values.accountId, debit: paid, credit: received, note: "" },
    ],
  })
  await tx
    .update(bankLines)
    .set({ journalId })
    .where(and(eq(bankLines.orgId, orgId), eq(bankLines.id, lineId)))
  if ((await submitJournal(workspace, journalId)) !== "posted") return "approval"

  const [posted] = await tx
    .select({ entryId: journalLines.entryId, lineNumber: journalLines.lineNumber })
    .from(journalLines)
    .innerJoin(journals, eq(journals.entryId, journalLines.entryId))
    .where(
      and(
        eq(journals.orgId, orgId),
        eq(journals.id, journalId),
        eq(journalLines.accountId, bankAccountId)
      )
    )
  await matchLines(workspace, bankAccountId, [{ lineIds: [lineId], entries: [posted] }])
  return "matched"
}
