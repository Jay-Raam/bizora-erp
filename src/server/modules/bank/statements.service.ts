import "server-only"
import { and, asc, desc, eq, sql } from "drizzle-orm"
import type { z } from "zod"
import type { loadLinesSchema } from "@/shared/bank/bank.schema"
import { formatDate, type IsoDate } from "@/shared/dates"
import { formatMoney, type Paise } from "@/shared/money"
import { accounts, bankLines, bankStatements } from "../../db/schema"
import { AppError, databaseCode, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"
import { toSafeNumber } from "../ledger/balances.service"
import { openingOf, placeLines, type StoredLine } from "./bank.rules"

/** PostgreSQL refuses lines that do not follow each other, and matches that do not add up. */
export const BANK_RULE_BROKEN = "KL010"

export async function findBankAccount({ tx, access }: Workspace, id: string) {
  const [account] = await tx
    .select({ id: accounts.id, name: accounts.name })
    .from(accounts)
    .where(
      and(
        eq(accounts.orgId, access.organisation.id),
        eq(accounts.id, id),
        eq(accounts.holdsMoney, true)
      )
    )
  if (!account) throw notFound("The bank account")
  return account
}

export type BankAccount = {
  id: string
  code: string
  name: string
  /** The last day the bank told us about. */
  lastDay: IsoDate | null
  openLines: number
}

/** Every bank account, and how far its statements go. Cash in hand has no statements. */
export async function listBankAccounts({
  tx,
  access,
}: Workspace): Promise<BankAccount[]> {
  const { rows } = await tx.execute<BankAccount>(sql`
    select a.id, a.code, a.name, max(l.date)::text as "lastDay",
           count(l.id) filter (where l.match_id is null)::int as "openLines"
    from accounts a
    left join bank_lines l on l.org_id = a.org_id and l.account_id = a.id
    where a.org_id = ${access.organisation.id} and a.holds_money and a.system_key is distinct from 'cash'
      and (a.closed_at is null or l.id is not null)
    group by a.id order by a.code`)
  return rows
}

/** One change at a time for each account, so two files cannot take the same place. */
export async function lockLines({ tx, access }: Workspace, accountId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`bank ${access.organisation.id} ${accountId}`}, 0))`
  )
}

/**
 * Adds one part of a bank's file. Lines that are already here are skipped, so files may overlap
 * and the same file can be loaded again.
 */
export async function loadLines(
  workspace: Workspace,
  { accountId, statementId, fileName, lines }: z.output<typeof loadLinesSchema>
): Promise<{ statementId: string | null; added: number }> {
  const { tx, access } = workspace
  const orgId = access.organisation.id
  const account = await findBankAccount(workspace, accountId)
  await lockLines(workspace, accountId)

  const stored = await findNearby(workspace, accountId, lines)
  const start = placeLines(lines, stored)
  if (start === null) throw doesNotFollow(stored)
  const positions = stored.map((line) => line.position)
  const [first, last] = [Math.min(...positions), Math.max(...positions)]
  const added = lines
    .map((line, index) => ({ ...line, position: start + index }))
    .filter(({ position }) => stored.length === 0 || position < first || position > last)
  if (added.length === 0) return { statementId, added: 0 }

  const file = statementId
    ? await findStatement(workspace, accountId, statementId)
    : await addStatement(workspace, account, fileName)
  try {
    await tx
      .insert(bankLines)
      .values(added.map((line) => ({ ...line, orgId, accountId, statementId: file })))
  } catch (error) {
    if (databaseCode(error) === BANK_RULE_BROKEN) throw doesNotFollow(stored)
    throw error
  }
  return { statementId: file, added: added.length }
}

/** The stored lines of the same days as the file, and the first and the last one of all. */
async function findNearby(
  { tx, access }: Workspace,
  accountId: string,
  lines: { date: IsoDate }[]
): Promise<StoredLine[]> {
  const days = lines.map((line) => line.date).sort()
  const { rows } = await tx.execute<{
    position: number
    date: string
    amount: string
    balance: string
  }>(sql`
    with mine as (
      select position, date, amount, balance from bank_lines
      where org_id = ${access.organisation.id} and account_id = ${accountId}
    ), near as (
      select min(position) as low, max(position) as high from mine
      where date between ${days[0]} and ${days[days.length - 1]}
    )
    select position, date::text as date, amount::text as amount, balance::text as balance from mine, near
    where position between low and high
      or position = (select min(position) from mine) or position = (select max(position) from mine)
    order by position`)
  return rows.map((row) => ({
    ...row,
    amount: toSafeNumber(row.amount),
    balance: toSafeNumber(row.balance),
  }))
}

function doesNotFollow(stored: StoredLine[]) {
  const [first, last] = [stored[0], stored[stored.length - 1]]
  return new AppError(
    "CONFLICT",
    `This file does not connect to the lines you already have. They start on ${formatDate(first.date)} with ${formatMoney(openingOf(first))} and end on ${formatDate(last.date)} with ${formatMoney(last.balance)}. Check the account, or load the days between first.`,
    "gap"
  )
}

async function findStatement(
  { tx, access }: Workspace,
  accountId: string,
  id: string
): Promise<string> {
  const [statement] = await tx
    .select({ id: bankStatements.id })
    .from(bankStatements)
    .where(
      and(
        eq(bankStatements.orgId, access.organisation.id),
        eq(bankStatements.accountId, accountId),
        eq(bankStatements.id, id),
        eq(bankStatements.loadedBy, access.user.id)
      )
    )
  if (!statement) throw notFound("The bank statement")
  return statement.id
}

async function addStatement(
  workspace: Workspace,
  account: { id: string; name: string },
  fileName: string
): Promise<string> {
  const { tx, access } = workspace
  const [statement] = await tx
    .insert(bankStatements)
    .values({
      orgId: access.organisation.id,
      accountId: account.id,
      fileName: fileName || "Bank statement",
      loadedBy: access.user.id,
    })
    .returning({ id: bankStatements.id })
  await recordHistory(workspace, {
    action: "bank.loaded",
    entityType: "bankStatement",
    entityId: statement.id,
    label: account.name,
    changes: [{ field: "File", before: null, after: fileName }],
  })
  return statement.id
}

export type LoadedStatement = {
  id: string
  fileName: string
  from: IsoDate
  to: IsoDate
  lines: number
  matched: number
  closing: Paise
  loadedBy: string
  loadedAt: Date
}

/** The newest hundred files of an account. */
export async function listStatements(
  { tx, access }: Workspace,
  accountId: string
): Promise<LoadedStatement[]> {
  const { rows } = await tx.execute<
    Omit<LoadedStatement, "closing" | "loadedAt"> & { closing: string; loadedAt: string }
  >(sql`
    select s.id, s.file_name as "fileName", coalesce(u.name, 'Someone who left') as "loadedBy", s.loaded_at as "loadedAt",
           min(l.date)::text as "from", max(l.date)::text as "to", count(*)::int as lines,
           count(l.match_id)::int as matched,
           (array_agg(l.balance order by l.position desc))[1]::text as closing
    from bank_statements s
    join bank_lines l on l.org_id = s.org_id and l.statement_id = s.id
    left join users u on u.id = s.loaded_by
    where s.org_id = ${access.organisation.id} and s.account_id = ${accountId}
    group by s.id, u.name order by max(l.position) desc limit 100`)
  return rows.map((row) => ({
    ...row,
    closing: toSafeNumber(row.closing),
    loadedAt: new Date(row.loadedAt),
  }))
}

/** For a file that was loaded by mistake. Its lines must be free, and at one end of all lines. */
export async function removeStatement(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const mine = and(
    eq(bankStatements.orgId, access.organisation.id),
    eq(bankStatements.id, id)
  )
  const [statement] = await tx
    .select({
      accountId: bankStatements.accountId,
      fileName: bankStatements.fileName,
      account: accounts.name,
    })
    .from(bankStatements)
    .innerJoin(accounts, eq(accounts.id, bankStatements.accountId))
    .where(mine)
  if (!statement) throw notFound("The bank statement")
  await lockLines(workspace, statement.accountId)
  const ofStatement = and(
    eq(bankLines.orgId, access.organisation.id),
    eq(bankLines.statementId, id)
  )
  const matched = await tx.$count(
    bankLines,
    and(ofStatement, sql`${bankLines.matchId} is not null`)
  )
  if (matched > 0)
    throw new AppError(
      "CONFLICT",
      `${matched} of its lines ${matched === 1 ? "is" : "are"} matched. Take those matches apart first.`
    )
  try {
    await tx.delete(bankLines).where(ofStatement)
  } catch (error) {
    if (databaseCode(error) !== BANK_RULE_BROKEN) throw error
    throw new AppError(
      "CONFLICT",
      "Other files continue on both sides of this one. Remove the newest or the oldest file first."
    )
  }
  await tx.delete(bankStatements).where(mine)
  await recordHistory(workspace, {
    action: "bank.removed",
    entityType: "bankStatement",
    entityId: id,
    label: statement.account,
    changes: [{ field: "File", before: statement.fileName, after: null }],
  })
}

/** The first and the last line of an account, which say what the bank had before and after. */
export async function findEnds({ tx, access }: Workspace, accountId: string) {
  const end = async (direction: typeof asc) => {
    const [line] = await tx
      .select({
        date: bankLines.date,
        amount: bankLines.amount,
        balance: bankLines.balance,
      })
      .from(bankLines)
      .where(
        and(
          eq(bankLines.orgId, access.organisation.id),
          eq(bankLines.accountId, accountId)
        )
      )
      .orderBy(direction(bankLines.position))
      .limit(1)
    return line ?? null
  }
  const [first, last] = [await end(asc), await end(desc)]
  return first && last ? { first, last } : null
}
