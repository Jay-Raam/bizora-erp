import "server-only"
import { and, eq, gte, lt, or, sql } from "drizzle-orm"
import { addDays, startOfWeek, type IsoDate } from "@/shared/dates"
import type { Paise } from "@/shared/money"
import { accounts, contacts, documents, ledgerDays } from "../../db/schema"
import { whereAllowed, type Workspace } from "../access/workspace"

export const WEEKS_AHEAD = 6

export type MoneyWeek = {
  start: IsoDate
  end: IsoDate
  moneyIn: Paise
  moneyOut: Paise
  /** Money in the bank at the end of the week if everything is paid on its due date. */
  balance: Paise
}

/**
 * What is due by week. Overdue bills count in the first week because they must be paid.
 * Overdue invoices are left out: assuming that late customers pay now would hide a cash gap.
 */
export async function moneyAhead(workspace: Workspace, today: IsoDate) {
  const { tx, access } = workspace
  const orgId = access.organisation.id
  const [{ inBank }] = await tx
    .select({
      inBank:
        sql<number>`coalesce(sum(${ledgerDays.debit} - ${ledgerDays.credit}), 0)::bigint`.mapWith(
          Number
        ),
    })
    .from(ledgerDays)
    .innerJoin(accounts, eq(accounts.id, ledgerDays.accountId))
    .where(
      and(
        eq(ledgerDays.orgId, orgId),
        eq(accounts.holdsMoney, true),
        whereAllowed(workspace, "moneyAhead.view", ledgerDays.branchId)
      )
    )
  // By day, which the index gives at once. Weeks are worked out here.
  const byDay = await tx
    .select({
      kind: documents.kind,
      dueDate: documents.dueDate,
      count: sql<number>`count(*)::int`,
      amount: sql<number>`sum(${documents.total} - ${documents.settled})::bigint`.mapWith(
        Number
      ),
    })
    .from(documents)
    .where(
      and(
        eq(documents.orgId, orgId),
        eq(documents.status, "open"),
        sql`${documents.settled} < ${documents.total}`,
        sql`${documents.kind} in ('invoice', 'bill')`,
        whereAllowed(workspace, "moneyAhead.view", documents.branchId)
      )
    )
    .groupBy(documents.kind, documents.dueDate)
  const due = byDay.map((row) => ({
    ...row,
    week: startOfWeek(row.dueDate),
    late: row.dueDate < today,
  }))

  const total = (fits: (row: (typeof due)[number]) => boolean) =>
    due.filter(fits).reduce((sum, row) => sum + row.amount, 0)
  const firstWeek = startOfWeek(today)
  let balance = inBank
  const weeks: MoneyWeek[] = Array.from({ length: WEEKS_AHEAD }, (_, index) => {
    const start = addDays(firstWeek, index * 7)
    const moneyIn = total(
      (row) => row.kind === "invoice" && !row.late && row.week === start
    )
    const moneyOut = total(
      (row) => row.kind === "bill" && (row.late ? index === 0 : row.week === start)
    )
    balance += moneyIn - moneyOut
    return { start, end: addDays(start, 6), moneyIn, moneyOut, balance }
  })
  const late = (kind: string) => ({
    amount: total((row) => row.kind === kind && row.late),
    count: due
      .filter((row) => row.kind === kind && row.late)
      .reduce((sum, row) => sum + row.count, 0),
  })
  return {
    inBank,
    weeks,
    toReceive: total((row) => row.kind === "invoice"),
    toPay: total((row) => row.kind === "bill"),
    lateInvoices: late("invoice"),
    lateBills: late("bill"),
  }
}

/** The invoices and bills behind one week. Late bills are part of this week, as in the chart. */
export async function dueInWeek(workspace: Workspace, week: IsoDate, today: IsoDate) {
  const start = startOfWeek(week)
  const isThisWeek = start === startOfWeek(today)
  const { tx, access } = workspace
  return tx
    .select({
      id: documents.id,
      kind: sql<"invoice" | "bill">`${documents.kind}`,
      number: documents.number,
      contact: contacts.name,
      dueDate: documents.dueDate,
      open: sql<number>`(${documents.total} - ${documents.settled})::bigint`.mapWith(
        Number
      ),
    })
    .from(documents)
    .innerJoin(contacts, eq(contacts.id, documents.contactId))
    .where(
      and(
        eq(documents.orgId, access.organisation.id),
        eq(documents.status, "open"),
        sql`${documents.settled} < ${documents.total}`,
        sql`${documents.kind} in ('invoice', 'bill')`,
        sql`${documents.dueDate} <= ${addDays(start, 6)}`,
        or(
          and(gte(documents.dueDate, start), gte(documents.dueDate, today)),
          isThisWeek
            ? and(eq(documents.kind, "bill"), lt(documents.dueDate, today))
            : undefined
        ),
        whereAllowed(workspace, "moneyAhead.view", documents.branchId)
      )
    )
    .orderBy(documents.dueDate, documents.id)
    .limit(50)
}
