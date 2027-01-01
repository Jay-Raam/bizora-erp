import "server-only"
import { randomUUID } from "node:crypto"
import { and, asc, between, eq, isNull } from "drizzle-orm"
import { toCsv } from "@/shared/csv"
import {
  addMonths,
  formatDate,
  formatMonth,
  todayInIndia,
  type IsoDate,
} from "@/shared/dates"
import { formatMoney, sum, type Paise } from "@/shared/money"
import { TDS_KINDS, tdsCode, tdsDueOn, type TdsKind } from "@/shared/tds"
import type { TdsPaymentValues } from "@/shared/trade/tds.schema"
import { accounts, contacts, documents, tdsPayments } from "../../db/schema"
import { AppError, notFound } from "../../errors"
import { takeTurnsFor } from "../access/branch-lists"
import { narrowTo, type Workspace } from "../access/workspace"
import { readContactPan } from "../contacts/contacts.service"
import { recordHistory } from "../history/record"
import {
  checkBooksOpen,
  postEntry,
  reverseEntry,
  systemAccount,
} from "../ledger/ledger.service"
import { checkMoneyAccount } from "../payments/payments.service"
import { recordExport } from "../reports/reports.service"

/**
 * The tax held back from vendors, month by month, and the payments of it to the government. All
 * branches share one tax number (TAN), so this is for the whole organisation.
 */

const firstDay = (month: string): IsoDate => `${month}-01`
const lastDay = (month: string): IsoDate =>
  new Date(Date.parse(addMonths(firstDay(month), 1)) - 86_400_000)
    .toISOString()
    .slice(0, 10)

const billsBetween = ({ tx, access }: Workspace, from: IsoDate, to: IsoDate) =>
  tx
    .select({
      id: documents.id,
      number: documents.number,
      reference: documents.reference,
      date: documents.date,
      branchId: documents.branchId,
      kind: documents.tdsKind,
      base: documents.tdsBase,
      rate: documents.tdsRate,
      tax: documents.tds,
      contact: {
        id: contacts.id,
        name: contacts.name,
        gstin: contacts.gstin,
        pan: contacts.pan,
      },
    })
    .from(documents)
    .innerJoin(contacts, eq(contacts.id, documents.contactId))
    .where(
      and(
        eq(documents.orgId, access.organisation.id),
        eq(documents.kind, "bill"),
        eq(documents.status, "open"),
        between(documents.date, from, to)
      )
    )
    .orderBy(asc(documents.date), asc(documents.id))

const paymentsBetween = ({ tx, access }: Workspace, from: string, to: string) =>
  tx
    .select({ payment: tdsPayments, account: accounts.name })
    .from(tdsPayments)
    .innerJoin(accounts, eq(accounts.id, tdsPayments.accountId))
    .where(
      and(
        eq(tdsPayments.orgId, access.organisation.id),
        between(tdsPayments.month, from, to)
      )
    )
    .orderBy(asc(tdsPayments.month), asc(tdsPayments.id))

/** One financial year, such as 2026 for April 2026 to March 2027. */
export async function listTds(workspace: Workspace, year: number) {
  const narrowed = await narrowTo(workspace, "tds.view")
  const months = Array.from({ length: 12 }, (_, index) =>
    addMonths(`${year}-04-01`, index).slice(0, 7)
  )
  const bills = (
    await billsBetween(narrowed, firstDay(months[0]), lastDay(months[11]))
  ).filter((bill) => bill.tax > 0)
  const payments = await paymentsBetween(narrowed, months[0], months[11])
  return {
    months: months.flatMap((month) => {
      const own = bills.filter((bill) => bill.date.startsWith(month))
      const paid = sum(
        payments
          .filter(({ payment }) => payment.month === month && !payment.cancelledAt)
          .map(({ payment }) => payment.amount)
      )
      if (own.length === 0 && paid === 0) return []
      const deducted = sum(own.map((bill) => bill.tax))
      return [
        {
          month,
          deducted,
          paid,
          left: deducted - paid,
          dueOn: tdsDueOn(month),
          kinds: groupByCode(own),
        },
      ]
    }),
    payments: payments.map(({ payment, account }) => ({
      ...payment,
      account,
      cancelled: payment.cancelledAt !== null,
    })),
  }
}

type Bill = Awaited<ReturnType<typeof billsBetween>>[number]

/** As the portal asks for it: one amount for each payment code. */
function groupByCode(bills: Bill[]) {
  const groups = new Map<
    string,
    { kind: TdsKind; code: string; bills: number; tax: Paise }
  >()
  for (const { kind, contact, tax } of bills) {
    const code = tdsCode(kind!, readContactPan(contact))
    const known = groups.get(code) ?? { kind: kind!, code, bills: 0, tax: 0 }
    groups.set(code, { ...known, bills: known.bills + 1, tax: known.tax + tax })
  }
  return [...groups.values()].toSorted((a, b) => a.code.localeCompare(b.code))
}

/** What each branch still owes of one month. */
async function leftByBranch(workspace: Workspace, month: string) {
  const left = new Map<string, Paise>()
  const add = (branchId: string, amount: Paise) =>
    left.set(branchId, (left.get(branchId) ?? 0) + amount)
  for (const { branchId, tax } of await billsBetween(
    workspace,
    firstDay(month),
    lastDay(month)
  ))
    add(branchId, tax)
  for (const { payment } of await paymentsBetween(workspace, month, month))
    if (!payment.cancelledAt)
      for (const part of payment.parts) add(part.branchId, -part.amount)
  return left
}

/** Money that went to the government with one challan. */
export async function payTds(workspace: Workspace, values: TdsPaymentValues) {
  const narrowed = await narrowTo(workspace, "tds.add")
  const { tx, access } = narrowed
  const { month, amount, date, branchId, accountId } = values
  if (date < firstDay(month))
    throw new AppError("INVALID", "It cannot be paid before its month.", "date")
  checkBooksOpen(narrowed, date)
  await checkMoneyAccount(narrowed, accountId, branchId)
  await takeTurnsFor(narrowed, `tds paid ${month}`)
  const open = [...(await leftByBranch(narrowed, month))].filter(([, left]) => left > 0)
  const left = sum(open.map(([, part]) => part))
  if (amount > left)
    throw new AppError(
      "INVALID",
      `Only ${formatMoney(left)} of ${formatMonth(month)} is still to pay. Interest and late fees are an expense, not TDS.`,
      "amount"
    )
  let rest = amount
  const parts = open.flatMap(([branch, part]) => {
    const taken = Math.min(rest, part)
    rest -= taken
    return taken > 0 ? [{ branchId: branch, amount: taken }] : []
  })
  const id = randomUUID()
  const owed = await systemAccount(narrowed, "tds_vendors")
  const entry = await postEntry(narrowed, {
    branchId,
    date,
    memo: `TDS on bills of ${formatMonth(month)}, challan ${values.challan}`,
    series: "TD",
    source: { type: "tdsPayment", id },
    lines: [
      ...parts.map((part) => ({
        accountId: owed,
        branchId: part.branchId,
        debit: part.amount,
        credit: 0,
        note: "",
      })),
      { accountId, branchId, debit: 0, credit: amount, note: "" },
    ],
  })
  await tx.insert(tdsPayments).values({
    ...values,
    id,
    parts,
    orgId: access.organisation.id,
    entryId: entry.id,
    createdBy: access.user.id,
  })
  await record(narrowed, { id, month, challan: values.challan }, "paid", amount)
  return id
}

/** For one that was entered by mistake. */
export async function cancelTdsPayment(workspace: Workspace, id: string) {
  const narrowed = await narrowTo(workspace, "tds.delete")
  const { tx, access } = narrowed
  const [payment] = await tx
    .select()
    .from(tdsPayments)
    .where(
      and(
        eq(tdsPayments.orgId, access.organisation.id),
        eq(tdsPayments.id, id),
        isNull(tdsPayments.cancelledAt)
      )
    )
    .for("update")
  if (!payment) throw notFound("The payment")
  const today = todayInIndia()
  const date = today < payment.date ? payment.date : today
  checkBooksOpen(narrowed, date)
  await reverseEntry(narrowed, payment.entryId, {
    date,
    memo: `Cancelled: TDS of ${formatMonth(payment.month)}, challan ${payment.challan}`,
    source: { type: "tdsPayment", id },
  })
  await tx
    .update(tdsPayments)
    .set({ cancelledAt: new Date() })
    .where(eq(tdsPayments.id, id))
  await record(narrowed, payment, "cancelled", payment.amount)
}

const record = (
  workspace: Workspace,
  { id, month, challan }: { id: string; month: string; challan: string },
  what: "paid" | "cancelled",
  amount: Paise
) =>
  recordHistory(workspace, {
    action: `tds.${what}`,
    entityType: "tds",
    entityId: id,
    label: `${formatMonth(month)}, challan ${challan}`,
    changes: [{ field: "Amount", before: null, after: formatMoney(amount) }],
  })

/** Every bill of a quarter with its tax and challan, to prepare the quarterly statement. */
export async function tdsBillsFile(
  workspace: Workspace,
  year: number,
  quarter: number
): Promise<string> {
  const narrowed = await narrowTo(workspace, "tds.view")
  const first = addMonths(`${year}-04-01`, (quarter - 1) * 3)
  const [from, to] = [first.slice(0, 7), addMonths(first, 2).slice(0, 7)]
  const bills = (await billsBetween(narrowed, firstDay(from), lastDay(to))).filter(
    (bill) => bill.tax > 0
  )
  const payments = (await paymentsBetween(narrowed, from, to)).filter(
    ({ payment }) => !payment.cancelledAt
  )
  await recordExport(
    narrowed,
    `TDS on bills, ${formatMonth(from)} to ${formatMonth(to)}`,
    "CSV"
  )
  const rupees = (amount: Paise) => (amount / 100).toFixed(2)
  return toCsv(
    [
      "Vendor",
      "PAN",
      "Payment code",
      "What for",
      "Our number",
      "Vendor's number",
      "Bill date",
      "Amount taxed",
      "Rate %",
      "TDS",
      "Challans of the month (BSR code, date, number)",
    ],
    bills.map((bill) => {
      const pan = readContactPan(bill.contact)
      return [
        bill.contact.name,
        pan ?? "PANNOTAVBL",
        tdsCode(bill.kind!, pan),
        TDS_KINDS[bill.kind!].label,
        bill.number ?? "",
        bill.reference,
        formatDate(bill.date),
        rupees(bill.base),
        (bill.rate / 100).toString(),
        rupees(bill.tax),
        payments
          .filter(({ payment }) => bill.date.startsWith(payment.month))
          .map(
            ({ payment }) =>
              `${payment.bsrCode} ${formatDate(payment.date)} ${payment.challan}`
          )
          .join("; "),
      ]
    })
  )
}
