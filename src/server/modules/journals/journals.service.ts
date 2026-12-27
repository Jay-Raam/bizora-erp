import "server-only"
import { and, eq, inArray, or, sql } from "drizzle-orm"
import { journalTotals, type JournalValues } from "@/shared/accounting/journal.schema"
import { formatDate, type IsoDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import {
  accounts,
  branches,
  journalEntries,
  journals,
  users,
  type JournalLine,
  type JournalStatus,
} from "../../db/schema"
import { AppError, isUniqueViolation, notAllowed, notFound } from "../../errors"
import {
  contains,
  pageAfter,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import type { Workspace } from "../access/workspace"
import { requestApproval, withdrawRequest } from "../approvals/approvals.service"
import { registerApprovalSubject } from "../approvals/subjects"
import { findChanges, recordHistory } from "../history/record"
import { reverseLines } from "../ledger/ledger.rules"
import {
  checkBooksOpen,
  findEntry,
  findReversalOf,
  postEntry,
} from "../ledger/ledger.service"
import { findBranch } from "../organisation/organisation.service"
import { nameOrLeft } from "../team/person-name"

type Journal = typeof journals.$inferSelect

const describe = (journal: { date: IsoDate; memo: string; amount: number }) => ({
  date: formatDate(journal.date),
  memo: journal.memo,
  amount: formatMoney(journal.amount),
})
const LABELS = { date: "Date", memo: "Memo", amount: "Amount", lines: "Lines" }

function record(
  workspace: Workspace,
  journal: Journal,
  action: string,
  changes = findChanges({}, {}, {})
) {
  return recordHistory(workspace, {
    action: `journal.${action}`,
    entityType: "journal",
    entityId: journal.id,
    label: journal.memo,
    branchId: journal.branchId,
    changes,
  })
}

// ---------- Writing ----------

/** Leave the id out for a new journal. Only drafts can be changed. */
export async function saveJournal(
  workspace: Workspace,
  id: string | null,
  values: JournalValues
): Promise<string> {
  const { tx, access } = workspace
  if (!access.can(id ? "journal.edit" : "journal.add", values.branchId))
    throw notAllowed()
  await findBranch(workspace, values.branchId, true)
  await checkAccounts(workspace, values.lines)
  const amount = journalTotals(values.lines).debit

  if (!id) {
    const [journal] = await tx
      .insert(journals)
      .values({
        ...values,
        amount,
        orgId: access.organisation.id,
        createdBy: access.user.id,
      })
      .returning()
    await record(
      workspace,
      journal,
      "created",
      findChanges(LABELS, {}, describe(journal))
    )
    return journal.id
  }

  const before = await lockJournal(workspace, id)
  if (before.status !== "draft")
    throw new AppError("CONFLICT", "Only a draft can be changed.")
  const reversalChanged =
    before.reversesEntryId !== null &&
    (before.branchId !== values.branchId ||
      linesKey(before.lines) !== linesKey(values.lines))
  if (reversalChanged) {
    throw new AppError(
      "CONFLICT",
      "A reversal must cancel the first entry exactly. Change only its date or memo."
    )
  }
  const [after] = await tx
    .update(journals)
    .set({ ...values, amount, version: before.version + 1 })
    .where(eq(journals.id, id))
    .returning()
  const linesChanged = linesKey(before.lines) !== linesKey(after.lines)
  const changes = findChanges(
    LABELS,
    { ...describe(before), lines: linesChanged ? `${before.lines.length} lines` : null },
    {
      ...describe(after),
      lines: linesChanged ? `${after.lines.length} lines, changed` : null,
    }
  )
  if (changes.length > 0) await record(workspace, after, "changed", changes)
  return id
}

const linesKey = (lines: JournalLine[]) =>
  JSON.stringify(
    lines.map((line) => [line.accountId, line.debit, line.credit, line.note])
  )

/** These must always equal the open invoices, the open bills and the goods on the shelves. */
const KEPT_BY_APP = new Set(["receivables", "payables", "inventory", "staff_loans"])

async function checkAccounts({ tx, access }: Workspace, lines: JournalLine[]) {
  const ids = [...new Set(lines.map((line) => line.accountId))]
  const found = await tx
    .select({ name: accounts.name, systemKey: accounts.systemKey })
    .from(accounts)
    .where(and(eq(accounts.orgId, access.organisation.id), inArray(accounts.id, ids)))
  if (found.length !== ids.length) throw notFound("One of the accounts")
  const kept = found.find((account) => KEPT_BY_APP.has(account.systemKey ?? ""))
  if (!kept) return
  throw new AppError(
    "INVALID",
    `"${kept.name}" follows your invoices, bills, stock and staff loans. Change those instead.`
  )
}

/** Sends a draft for approval, or posts it when no rule covers it. */
export async function submitJournal(
  workspace: Workspace,
  id: string
): Promise<JournalStatus> {
  const journal = await lockJournal(workspace, id)
  if (journal.status !== "draft")
    throw new AppError("CONFLICT", "This journal was already sent.")
  const { difference } = journalTotals(journal.lines)
  if (difference !== 0) {
    const side = difference > 0 ? "credits" : "debits"
    throw new AppError(
      "INVALID",
      `The ${side} are short by ${formatMoney(Math.abs(difference))}.`
    )
  }
  checkBooksOpen(workspace, journal.date)

  const needsApproval = await requestApproval(workspace, {
    kind: "journal",
    subjectId: journal.id,
    subjectVersion: journal.version,
    branchId: journal.branchId,
    title: journal.memo,
    amount: journal.amount,
  })
  if (!needsApproval) {
    await post(workspace, journal)
    return "posted"
  }
  await workspace.tx
    .update(journals)
    .set({ status: "approval" })
    .where(eq(journals.id, id))
  return "approval"
}

async function post(workspace: Workspace, journal: Journal) {
  const entry = await postEntry(workspace, {
    branchId: journal.branchId,
    date: journal.date,
    memo: journal.memo,
    series: "JV",
    source: { type: "journal", id: journal.id },
    lines: journal.lines,
    reversesId: journal.reversesEntryId,
  })
  await workspace.tx
    .update(journals)
    .set({ status: "posted", entryId: entry.id })
    .where(eq(journals.id, journal.id))
  await record(workspace, journal, "posted", [
    { field: "Number", before: null, after: entry.number },
  ])
}

/** Takes a journal back from approval, to change it. */
export async function withdrawJournal(workspace: Workspace, id: string) {
  // The request is locked before the journal, in the same order as when it is decided.
  await withdrawRequest(workspace, "journal", id)
  const journal = await lockJournal(workspace, id)
  await workspace.tx.update(journals).set({ status: "draft" }).where(eq(journals.id, id))
  await record(workspace, journal, "withdrawn")
}

export async function discardJournal(workspace: Workspace, id: string) {
  const journal = await lockJournal(workspace, id)
  if (journal.status !== "draft")
    throw new AppError("CONFLICT", "Only a draft can be discarded.")
  await workspace.tx
    .update(journals)
    .set({ status: "discarded" })
    .where(eq(journals.id, id))
  await record(workspace, journal, "discarded")
}

/** Makes a draft that cancels a posted journal exactly. It goes through approval like any other. */
export async function reverseJournal(
  workspace: Workspace,
  id: string,
  date: IsoDate
): Promise<string> {
  const { tx, access } = workspace
  const journal = await lockJournal(workspace, id)
  if (!journal.entryId)
    throw new AppError("CONFLICT", "Only a posted journal can be reversed.")
  const entry = await findEntry(workspace, journal.entryId)
  if (!entry) throw notFound("The entry")
  if (date < entry.date) {
    throw new AppError(
      "INVALID",
      "A reversal cannot be dated before the entry it cancels.",
      "date"
    )
  }
  checkBooksOpen(workspace, date)
  try {
    const [reversal] = await tx
      .insert(journals)
      .values({
        orgId: access.organisation.id,
        branchId: journal.branchId,
        date,
        memo: `Reversal of ${entry.number}: ${journal.memo}`.slice(0, 300),
        lines: reverseLines(journal.lines),
        amount: journal.amount,
        reversesEntryId: entry.id,
        createdBy: access.user.id,
      })
      .returning()
    await record(
      workspace,
      reversal,
      "created",
      findChanges(LABELS, {}, describe(reversal))
    )
    return reversal.id
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError("CONFLICT", "This journal already has a reversal.")
  }
}

/** Finds a journal in a branch where the person may write journals. */
async function lockJournal(workspace: Workspace, id: string): Promise<Journal> {
  const { tx, access } = workspace
  const [journal] = await tx
    .select()
    .from(journals)
    .where(and(eq(journals.orgId, access.organisation.id), eq(journals.id, id)))
    .for("update")
  if (!journal) throw notFound("The journal")
  return journal
}

// ---------- Approval ----------

registerApprovalSubject("journal", {
  sensitive: false,
  onApproved: async (workspace, id, version) => {
    const journal = await lockJournal(workspace, id)
    if (journal.status !== "approval" || journal.version !== version) {
      throw new AppError(
        "CONFLICT",
        "This journal has changed since it was sent. It has to be sent again."
      )
    }
    await post(workspace, journal)
  },
  onStopped: async (workspace, id) => {
    await workspace.tx
      .update(journals)
      .set({ status: "draft" })
      .where(eq(journals.id, id))
  },
  describe: async (workspace, id) => {
    const journal = await getJournal(workspace, id)
    return {
      summary: `${journal.lines.length} lines, dated ${formatDate(journal.date)}`,
      path: `/accounting/journals/${id}`,
      details: journal.lines.map((line) => ({
        label: line.note ? `${line.account}: ${line.note}` : line.account,
        value:
          line.debit > 0
            ? `Debit ${formatMoney(line.debit)}`
            : `Credit ${formatMoney(line.credit)}`,
      })),
    }
  },
})

// ---------- Reading ----------

export type JournalSort = "date" | "amount" | "memo"

const SORT: Record<JournalSort, SortColumn> = {
  date: { column: journals.date, type: "date" },
  amount: { column: journals.amount, type: "bigint" },
  memo: { column: journals.memo, type: "text" },
}

const listFields = {
  id: journals.id,
  date: journals.date,
  memo: journals.memo,
  amount: journals.amount,
  status: journals.status,
  number: journalEntries.number,
  branch: branches.name,
  createdBy: nameOrLeft,
}

export async function listJournals(
  { tx, access }: Workspace,
  request: PageRequest<JournalSort> & { status?: JournalStatus | null }
) {
  const page = pageAfter(request, SORT, journals.id, { field: "date", descending: true })
  const matches = and(
    eq(journals.orgId, access.organisation.id),
    // Discarded drafts stay out of the way unless they are asked for.
    request.status
      ? eq(journals.status, request.status)
      : sql`${journals.status} <> 'discarded'`,
    request.search
      ? or(
          contains(journals.memo, request.search),
          contains(sql`coalesce(${journalEntries.number}, '')`, request.search)
        )
      : undefined
  )
  const [{ total }] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(journals)
    .leftJoin(journalEntries, eq(journalEntries.id, journals.entryId))
    .where(matches)
  const rows = await tx
    .select({ ...listFields, sortValue: page.sortValue })
    .from(journals)
    .innerJoin(branches, eq(branches.id, journals.branchId))
    .leftJoin(users, eq(users.id, journals.createdBy))
    .leftJoin(journalEntries, eq(journalEntries.id, journals.entryId))
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return page.finish(rows, total)
}

export async function getJournal(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const [journal] = await tx
    .select({
      ...listFields,
      branchId: journals.branchId,
      lines: journals.lines,
      entryId: journals.entryId,
      reversesEntryId: journals.reversesEntryId,
    })
    .from(journals)
    .innerJoin(branches, eq(branches.id, journals.branchId))
    .leftJoin(users, eq(users.id, journals.createdBy))
    .leftJoin(journalEntries, eq(journalEntries.id, journals.entryId))
    .where(and(eq(journals.orgId, access.organisation.id), eq(journals.id, id)))
  if (!journal) throw notFound("The journal")

  const used = await tx
    .select({ id: accounts.id, code: accounts.code, name: accounts.name })
    .from(accounts)
    .where(
      inArray(
        accounts.id,
        journal.lines.map((line) => line.accountId)
      )
    )
  const reversal = journal.entryId
    ? await findReversalOf(workspace, journal.entryId)
    : undefined
  const reversed = journal.reversesEntryId
    ? await findEntry(workspace, journal.reversesEntryId)
    : undefined
  return {
    ...journal,
    lines: journal.lines.map((line) => {
      const account = used.find((entry) => entry.id === line.accountId)
      return {
        ...line,
        account: account ? `${account.code} ${account.name}` : "Unknown account",
      }
    }),
    reversedBy: reversal
      ? { number: reversal.number, journalId: reversal.sourceId }
      : null,
    reverses: reversed ? { number: reversed.number, journalId: reversed.sourceId } : null,
  }
}
