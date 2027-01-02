import "server-only"
import { and, eq, sql } from "drizzle-orm"
import { todayInIndia, type IsoDate } from "@/shared/dates"
import { formatMoney, type Paise } from "@/shared/money"
import {
  PAY_MODE_LABELS,
  payableOf,
  WALK_IN,
  type CounterSaleValues,
} from "@/shared/trade/counter"
import { contacts, counterSales, documents } from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import { takeTurnsFor } from "../access/branch-lists"
import { whereAllowed, type Workspace } from "../access/workspace"
import {
  cancelDocument,
  saveDocument,
  submitDocument,
} from "../documents/documents.service"
import { findBranch } from "../organisation/organisation.service"
import { cancelPayment, recordPayment } from "../payments/payments.service"
import { postRounding } from "../payments/rounding"

/**
 * Selling over the counter: the invoice and its money in one step. It all happens in one
 * transaction, so there is never an invoice without its money, or money without its goods.
 */

export type Sold = {
  id: string
  documentId: string
  total: Paise
  payable: Paise
  /** What the customer gets back. */
  change: Paise
}

export async function sellAtCounter(
  workspace: Workspace,
  values: CounterSaleValues
): Promise<Sold> {
  const { tx, access } = workspace
  const { id, branchId, mode, accountId, discount, given } = values
  for (const right of ["invoice.add", "receipt.add"] as const)
    if (!access.can(right, branchId)) throw notAllowed()
  // The same sale again, because the button was pressed twice or the answer got lost.
  await takeTurnsFor(workspace, `counter ${id}`)
  const before = await findSale(workspace, id)
  if (before) {
    if (before.payable === values.payable) return before
    throw new AppError(
      "CONFLICT",
      `This was sold already, for ${formatMoney(before.payable)}. Look at the sales of today, then start a new one.`
    )
  }

  const branch = await findBranch(workspace, branchId, true)
  const contactId = values.contactId ?? (await findWalkIn(workspace, branch.stateCode))
  const date = todayInIndia()
  const documentId = await saveDocument(workspace, "invoice", null, {
    branchId,
    contactId,
    date,
    dueDate: date,
    // The goods are handed over here, wherever the customer comes from.
    placeOfSupply: branch.stateCode,
    reference: "",
    reverseCharge: false,
    notes: "",
    lines: values.lines.map((line) => ({
      ...line,
      accountId: null,
      description: "",
      hsn: "",
      discount,
      gstRate: 0,
    })),
  })
  if ((await submitDocument(workspace, documentId)) !== "open")
    throw new AppError(
      "CONFLICT",
      "This sale needs approval first, so it cannot be paid here. Write it under Invoices."
    )
  const [invoice] = await tx.select().from(documents).where(eq(documents.id, documentId))
  const payable = payableOf(invoice.total, mode)
  if (payable !== values.payable)
    throw new AppError(
      "CONFLICT",
      `A price has changed. This is ${formatMoney(payable)} now. Look at it and press again.`,
      "payable"
    )

  const payment = await recordPayment(workspace, "received", {
    branchId,
    contactId,
    date,
    amount: invoice.total,
    accountId,
    reference: `Counter, ${PAY_MODE_LABELS[mode]}`,
    settles: [{ documentId, amount: invoice.total, tds: 0 }],
  })
  const roundingEntryId = await postRounding(workspace, {
    saleId: id,
    branchId,
    date,
    accountId,
    more: payable - invoice.total,
    memo: `Rounded at the counter: ${invoice.number}`,
  })
  await tx.insert(counterSales).values({
    id,
    orgId: access.organisation.id,
    branchId,
    documentId,
    paymentId: payment.id,
    mode,
    date,
    payable,
    given: mode === "cash" ? given : null,
    roundingEntryId,
    createdBy: access.user.id,
  })
  return (await findSale(workspace, id))!
}

/** One contact for everybody without a name. It comes with the first sale. */
async function findWalkIn({ tx, access }: Workspace, stateCode: string): Promise<string> {
  const orgId = access.organisation.id
  await tx
    .insert(contacts)
    .values({
      orgId,
      name: WALK_IN,
      isCustomer: true,
      isVendor: false,
      isWalkIn: true,
      stateCode,
      termsDays: 0,
    })
    .onConflictDoNothing()
  const [walkIn] = await tx
    .select({ id: contacts.id, closedAt: contacts.closedAt })
    .from(contacts)
    .where(and(eq(contacts.orgId, orgId), eq(contacts.isWalkIn, true)))
  if (walkIn.closedAt)
    await tx.update(contacts).set({ closedAt: null }).where(eq(contacts.id, walkIn.id))
  return walkIn.id
}

async function findSale({ tx, access }: Workspace, id: string): Promise<Sold | null> {
  const [found] = await tx
    .select({ sale: counterSales, total: documents.total })
    .from(counterSales)
    .innerJoin(documents, eq(documents.id, counterSales.documentId))
    .where(and(eq(counterSales.orgId, access.organisation.id), eq(counterSales.id, id)))
  if (!found) return null
  const { payable, given, documentId } = found.sale
  return {
    id,
    documentId,
    total: found.total,
    payable,
    change: given === null ? 0 : given - payable,
  }
}

/** For goods that came straight back: the money, the invoice and the stock, all at once. */
export async function cancelCounterSale(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const [sale] = await tx
    .select()
    .from(counterSales)
    .where(and(eq(counterSales.orgId, access.organisation.id), eq(counterSales.id, id)))
  if (!sale) throw notFound("The sale")
  await cancelPayment(workspace, sale.paymentId)
  await cancelDocument(workspace, sale.documentId)
}

// ---------- The day ----------

export type CounterDaySale = {
  id: string
  documentId: string
  number: string
  customer: string
  /** Empty for somebody without a name. */
  isWalkIn: boolean
  mode: CounterSaleValues["mode"]
  payable: Paise
  given: Paise | null
  at: Date
  soldBy: string
  cancelled: boolean
}

/** What was sold at the counter on one day, to count the drawer in the evening. */
export async function counterDay(workspace: Workspace, date: IsoDate) {
  const { tx, access } = workspace
  const rows = await tx
    .select({
      id: counterSales.id,
      documentId: counterSales.documentId,
      number: sql<string>`coalesce(${documents.number}, '')`,
      customer: contacts.name,
      isWalkIn: contacts.isWalkIn,
      mode: counterSales.mode,
      payable: counterSales.payable,
      given: counterSales.given,
      at: counterSales.createdAt,
      soldBy: sql<string>`coalesce((select u.name from users u where u.id = ${counterSales.createdBy}), 'Someone who left')`,
      cancelled: sql<boolean>`${documents.status} = 'cancelled'`,
    })
    .from(counterSales)
    .innerJoin(documents, eq(documents.id, counterSales.documentId))
    .innerJoin(contacts, eq(contacts.id, documents.contactId))
    .where(
      and(
        eq(counterSales.orgId, access.organisation.id),
        eq(counterSales.date, date),
        whereAllowed(workspace, "receipt.view", counterSales.branchId)
      )
    )
    .orderBy(sql`${counterSales.createdAt} desc`, counterSales.id)
    .limit(2_000)
  return rows satisfies CounterDaySale[]
}
