import "server-only"
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm"
import { financialYear, formatDate, type IsoDate } from "@/shared/dates"
import {
  accounts,
  journalEntries,
  journalLines,
  numberSeries,
  type JournalLine,
} from "../../db/schema"
import { AppError, databaseCode } from "../../errors"
import { isListed } from "../access/branch-lists"
import type { Workspace } from "../access/workspace"
import { findBranch } from "../organisation/organisation.service"
import {
  balanceBranches,
  entryNumber,
  isBalanced,
  reverseLines,
  type BranchLine,
} from "./ledger.rules"

/**
 * The only code that writes to the books. Other modules describe what happened, and this
 * module knows nothing about them.
 */

const BOOKS_CLOSED = "KL003"

export type NewEntry = {
  branchId: string
  date: IsoDate
  memo: string
  /** Short name of the number series, such as "JV". */
  series: string
  /** What caused it. The database accepts one entry for each type and id, so nothing posts twice. */
  source: { type: string; id: string }
  lines: BranchLine[]
  reversesId?: string | null
  /** For the new entry of an edited bill, so that its source can post once more. */
  revision?: number
}

export async function postEntry(workspace: Workspace, entry: NewEntry) {
  const { tx, access } = workspace
  if (!isBalanced(entry.lines))
    throw new AppError("INVALID", "Debits and credits must be equal.")
  const orgId = access.organisation.id
  const branch = await findBranch(workspace, entry.branchId, true)
  await checkAccountsOpen(workspace, entry.lines, entry.branchId)
  const count = await takeNumber(workspace, branch.id, entry.series, entry.date)
  const number = entryNumber(entry.series, branch.code, financialYear(entry.date), count)
  const lines = balanceBranches(
    entry.lines,
    branch.id,
    await systemAccount(workspace, "between_branches")
  )

  try {
    const [posted] = await tx
      .insert(journalEntries)
      .values({
        orgId,
        branchId: branch.id,
        number,
        date: entry.date,
        memo: entry.memo,
        sourceType: entry.source.type,
        sourceId: entry.source.id,
        revision: entry.revision ?? 0,
        reversesId: entry.reversesId,
        postedBy: access.user.id,
      })
      .returning({ id: journalEntries.id, number: journalEntries.number })
    await tx.insert(journalLines).values(
      lines.map((line, index) => ({
        ...line,
        orgId,
        entryId: posted.id,
        lineNumber: index + 1,
      }))
    )
    return posted
  } catch (error) {
    if (databaseCode(error) === BOOKS_CLOSED) throw booksClosed(entry.date)
    throw error
  }
}

export const booksClosed = (date: IsoDate) =>
  new AppError(
    "CONFLICT",
    `The books are closed for ${formatDate(date)}. Use a later date.`,
    "date"
  )

/** Fails early, with a clear message. PostgreSQL checks again when the entry is saved. */
export function checkBooksOpen({ access }: Workspace, date: IsoDate) {
  const { closedThrough } = access.organisation
  if (closedThrough && date <= closedThrough) throw booksClosed(date)
}

/** Shares the rows, so an account cannot be closed while an entry is being posted to it. */
async function checkAccountsOpen(
  { tx, access }: Workspace,
  lines: (JournalLine & { branchId?: string | null })[],
  entryBranch: string
) {
  const ids = [...new Set(lines.map((line) => line.accountId))].sort()
  const found = await tx
    .select({
      id: accounts.id,
      name: accounts.name,
      closedAt: accounts.closedAt,
      branchIds: accounts.branchIds,
    })
    .from(accounts)
    .where(and(eq(accounts.orgId, access.organisation.id), inArray(accounts.id, ids)))
    .orderBy(accounts.id)
    .for("share")
  if (found.length !== ids.length)
    throw new AppError("INVALID", "One of the accounts does not exist.")
  const closed = found.find((account) => account.closedAt)
  if (closed) throw new AppError("CONFLICT", `The account "${closed.name}" is closed.`)
  for (const line of lines) {
    const account = found.find((one) => one.id === line.accountId)!
    if (!isListed(account.branchIds, line.branchId ?? entryBranch))
      throw new AppError(
        "CONFLICT",
        `The account "${account.name}" belongs to another branch.`
      )
  }
}

/** Numbers have no gaps: the count goes back if the entry is not saved. */
export async function takeNumber(
  { tx, access }: Workspace,
  branchId: string,
  series: string,
  date: IsoDate
): Promise<number> {
  const year = financialYear(date)
  const [{ count }] = await tx
    .insert(numberSeries)
    .values({
      orgId: access.organisation.id,
      branchId,
      series,
      financialYear: year,
      lastNumber: 1,
    })
    .onConflictDoUpdate({
      target: [numberSeries.branchId, numberSeries.series, numberSeries.financialYear],
      set: { lastNumber: sql`${numberSeries.lastNumber} + 1` },
    })
    .returning({ count: numberSeries.lastNumber })
  return count
}

/** The id of an account the app posts to by itself. */
export async function systemAccount(workspace: Workspace, key: string): Promise<string> {
  const id = (await systemAccounts(workspace)).get(key)
  if (!id) throw new Error(`The account "${key}" is missing`)
  return id
}

export async function systemAccounts({
  tx,
  access,
}: Workspace): Promise<Map<string, string>> {
  const rows = await tx
    .select({ id: accounts.id, key: accounts.systemKey })
    .from(accounts)
    .where(and(eq(accounts.orgId, access.organisation.id), isNotNull(accounts.systemKey)))
  return new Map(rows.map(({ id, key }) => [key!, id]))
}

/** Posts the exact opposite of an entry, for a document or payment that is cancelled. */
export async function reverseEntry(
  workspace: Workspace,
  entryId: string,
  reversal: { date: IsoDate; memo: string; source: NewEntry["source"] }
) {
  const entry = await findEntry(workspace, entryId)
  if (!entry) throw new Error("The entry to reverse is missing")
  const lines = await workspace.tx
    .select()
    .from(journalLines)
    .where(eq(journalLines.entryId, entryId))
    .orderBy(journalLines.lineNumber)
  return postEntry(workspace, {
    ...reversal,
    source: { type: `${reversal.source.type}.cancelled`, id: reversal.source.id },
    branchId: entry.branchId,
    date: reversal.date < entry.date ? entry.date : reversal.date,
    series: entry.number.split("/")[0],
    lines: reverseLines(
      lines.map(({ accountId, branchId, debit, credit, note }) => ({
        accountId,
        branchId,
        debit,
        credit,
        note,
      }))
    ),
    reversesId: entry.id,
    revision: entry.revision,
  })
}

export async function findEntry({ tx, access }: Workspace, id: string) {
  const [entry] = await tx
    .select()
    .from(journalEntries)
    .where(
      and(eq(journalEntries.orgId, access.organisation.id), eq(journalEntries.id, id))
    )
  return entry
}

export async function findReversalOf({ tx, access }: Workspace, entryId: string) {
  const [entry] = await tx
    .select({ number: journalEntries.number, sourceId: journalEntries.sourceId })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.orgId, access.organisation.id),
        isNotNull(journalEntries.reversesId),
        eq(journalEntries.reversesId, entryId)
      )
    )
  return entry
}
