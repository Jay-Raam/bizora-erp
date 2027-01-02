import "server-only"
import { randomUUID } from "node:crypto"
import { and, eq, inArray, isNull, lt, sql } from "drizzle-orm"
import { formatDate, todayInIndia, type IsoDate } from "@/shared/dates"
import { documentNumber } from "@/shared/gst"
import { formatMoney, sum, type Paise } from "@/shared/money"
import type { PaymentValues } from "@/shared/trade/document.schema"
import {
  accounts,
  branches,
  contacts,
  documents,
  payments,
  refunds,
  settlements,
  users,
} from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import {
  countRows,
  pageAfter,
  searchPattern,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import { listedIn } from "../access/branch-lists"
import { whereAllowed, type Workspace } from "../access/workspace"
import { requestApproval, withdrawRequest } from "../approvals/approvals.service"
import { registerApprovalSubject } from "../approvals/subjects"
import { findOpenContact } from "../contacts/contacts.service"
import {
  addSettled,
  lockDocuments,
  settle,
  settledBy,
  undoSettlements,
  type Document,
} from "../documents/settling"
import { recordHistory } from "../history/record"
import {
  checkBooksOpen,
  postEntry,
  reverseEntry,
  systemAccount,
  takeNumber,
} from "../ledger/ledger.service"
import { findBranch } from "../organisation/organisation.service"
import { cancelDeductionsOf, deduct, deductionsOf } from "./deductions.service"
import { undoRounding } from "./rounding"

type Payment = typeof payments.$inferSelect
export type PaymentKind = Payment["kind"]

type KindFacts = {
  side: "sales" | "purchases"
  settles: "invoice" | "bill"
  /** The notes that can be used in the same way as a payment. */
  note: "creditNote" | "debitNote"
  account: "receivables" | "payables"
  series: string
  ledgerSeries: string
  path: string
  page: "receipt" | "payment"
}

const KINDS: Record<PaymentKind, KindFacts> = {
  received: {
    side: "sales",
    settles: "invoice",
    note: "creditNote",
    account: "receivables",
    series: "R",
    ledgerSeries: "RC",
    path: "/sales/receipts",
    page: "receipt",
  },
  paid: {
    side: "purchases",
    settles: "bill",
    note: "debitNote",
    account: "payables",
    series: "V",
    ledgerSeries: "PY",
    path: "/purchases/payments",
    page: "payment",
  },
}

const conflict = (message: string) => new AppError("CONFLICT", message)

/**
 * Records money received or paid. Money that covers no invoice or bill yet stays with the
 * contact as an advance.
 */
export async function recordPayment(
  workspace: Workspace,
  kind: PaymentKind,
  values: PaymentValues
): Promise<{ id: string; status: Payment["status"] }> {
  const { tx, access } = workspace
  const { settles: plan, ...row } = values
  if (kind === "paid" && plan.some((entry) => entry.tds))
    throw new AppError("INVALID", "Tax held back from a vendor belongs on the bill.")
  if (!access.can(`${KINDS[kind].page}.add`, values.branchId)) throw notAllowed()
  await findBranch(workspace, values.branchId, true)
  checkBooksOpen(workspace, values.date)
  const contact = await findOpenContact(
    workspace,
    values.contactId,
    KINDS[kind].side,
    values.branchId
  )
  await checkMoneyAccount(workspace, values.accountId, values.branchId)
  await lockPlanned(workspace, { ...values, kind, plan })

  const [payment] = await tx
    .insert(payments)
    .values({
      ...row,
      kind,
      plan,
      status: "approval",
      orgId: access.organisation.id,
      createdBy: access.user.id,
    })
    .returning()
  const waits =
    kind === "paid" &&
    (await requestApproval(workspace, {
      kind: "payment",
      subjectId: payment.id,
      subjectVersion: 1,
      branchId: payment.branchId,
      title: `Payment to ${contact.name}`,
      amount: payment.amount,
    }))
  if (!waits) await post(workspace, payment)
  return { id: payment.id, status: waits ? "approval" : "posted" }
}

export async function checkMoneyAccount(
  { tx, access }: Workspace,
  id: string,
  /** Left out for what is paid for every branch at once, such as salaries. */
  branchId?: string
) {
  const [account] = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.orgId, access.organisation.id),
        eq(accounts.id, id),
        eq(accounts.holdsMoney, true),
        isNull(accounts.closedAt),
        branchId ? listedIn(accounts.branchIds, branchId) : undefined
      )
    )
  if (!account)
    throw new AppError("INVALID", "Choose a bank or cash account.", "accountId")
}

/** Holds the invoices or bills, and checks that each belongs to this contact and is that much open. */
async function lockPlanned(
  workspace: Workspace,
  payment: Pick<Payment, "kind" | "plan" | "contactId">
): Promise<Map<string, Document>> {
  const { settles } = KINDS[payment.kind]
  const locked = await lockDocuments(
    workspace,
    payment.plan.map((entry) => entry.documentId)
  )
  for (const { documentId, amount, tds = 0 } of payment.plan) {
    const document = locked.get(documentId)!
    if (document.kind !== settles || document.contactId !== payment.contactId)
      throw notFound(`The ${settles}`)
    const open = document.total - document.settled
    if (document.status !== "open" || amount + tds > open) {
      throw conflict(
        `Only ${formatMoney(document.status === "open" ? open : 0)} is still open on ${document.number}.`
      )
    }
  }
  return locked
}

async function post(workspace: Workspace, payment: Payment) {
  const { tx } = workspace
  const { account, series, ledgerSeries } = KINDS[payment.kind]
  const { branchId, date, amount, plan, kind } = payment
  const locked = await lockPlanned(workspace, payment)
  const branch = await findBranch(workspace, branchId, true)
  checkBooksOpen(workspace, date)
  const [contact] = await tx
    .select({ name: contacts.name })
    .from(contacts)
    .where(eq(contacts.id, payment.contactId))
  const count = await takeNumber(workspace, branchId, `document ${kind}`, date)
  const number = documentNumber(branch.code, date, series, count)
  const used = sum(plan.map((entry) => entry.amount))

  const contactAccount = await systemAccount(workspace, account)
  const received = kind === "received"
  // An invoice of another branch is paid on that branch's own books.
  const parts = perBranch(plan, locked)
  parts.set(branchId, (parts.get(branchId) ?? 0) + amount - used)
  const entry = await postEntry(workspace, {
    branchId,
    date,
    memo: `${received ? "Received from" : "Paid to"} ${contact.name}, ${number}`,
    series: ledgerSeries,
    source: { type: received ? "receipt" : "payment", id: payment.id },
    lines: [
      side(payment.accountId, branchId, amount, received),
      ...[...parts]
        .filter(([, part]) => part > 0)
        .map(([partBranch, part]) => side(contactAccount, partBranch, part, !received)),
    ],
  })
  await tx
    .update(payments)
    .set({ status: "posted", number, used, entryId: entry.id })
    .where(eq(payments.id, payment.id))
  for (const { documentId, amount: part, tds = 0 } of plan) {
    const document = locked.get(documentId)!
    if (part > 0) await settle(workspace, document, { paymentId: payment.id }, part)
    if (tds > 0)
      await deduct(
        workspace,
        document,
        { kind: "tds", date, amount: tds, note: `With ${number}` },
        payment.id
      )
  }
  await record(workspace, { ...payment, number }, "recorded", [
    { field: "Amount", before: null, after: formatMoney(amount) },
  ])
}

function perBranch(plan: Payment["plan"], locked: Map<string, Document>) {
  const parts = new Map<string, Paise>()
  for (const { documentId, amount } of plan) {
    const { branchId } = locked.get(documentId)!
    parts.set(branchId, (parts.get(branchId) ?? 0) + amount)
  }
  return parts
}

const side = (accountId: string, branchId: string, amount: Paise, isDebit: boolean) => ({
  accountId,
  branchId,
  debit: isDebit ? amount : 0,
  credit: isDebit ? 0 : amount,
  note: "",
})

async function record(
  workspace: Workspace,
  payment: Payment,
  what: string,
  changes: { field: string; before: null; after: string | null }[] = []
) {
  const [contact] = await workspace.tx
    .select({ name: contacts.name })
    .from(contacts)
    .where(eq(contacts.id, payment.contactId))
  const type = payment.kind === "received" ? "receipt" : "payment"
  await recordHistory(workspace, {
    action: `${type}.${what}`,
    entityType: type,
    entityId: payment.id,
    label: [payment.number ?? "Payment", contact.name].join(", "),
    branchId: payment.branchId,
    changes,
  })
}

async function lockPayment({ tx, access }: Workspace, id: string): Promise<Payment> {
  const [payment] = await tx
    .select()
    .from(payments)
    .where(and(eq(payments.orgId, access.organisation.id), eq(payments.id, id)))
    .for("update")
  if (!payment) throw notFound("The payment")
  return payment
}

const checkMay = ({ access }: Workspace, doing: "add" | "delete", payment: Payment) => {
  const { page } = KINDS[payment.kind]
  if (!access.can(`${page}.${doing}`, payment.branchId)) throw notAllowed()
}

/** Money given back to a customer, or got back from a vendor, out of an unused advance. */
export async function refundAdvance(
  workspace: Workspace,
  paymentId: string,
  { amount, date, accountId }: { amount: Paise; date: IsoDate; accountId: string }
) {
  const { tx, access } = workspace
  const payment = await lockPayment(workspace, paymentId)
  checkMayRefund(workspace, payment)
  if (payment.status !== "posted")
    throw conflict("Only a recorded payment can be refunded.")
  const left = payment.amount - payment.used
  if (amount > left)
    throw new AppError("INVALID", `Only ${formatMoney(left)} is not used yet.`, "amount")
  if (date < payment.date)
    throw new AppError("INVALID", "It cannot be before the money came.", "date")
  checkBooksOpen(workspace, date)
  await checkMoneyAccount(workspace, accountId, payment.branchId)

  const facts = KINDS[payment.kind]
  const id = randomUUID()
  const own = await systemAccount(workspace, facts.account)
  // Money leaves for a customer, and comes back from a vendor.
  const [debit, credit] =
    payment.kind === "received" ? [own, accountId] : [accountId, own]
  const entry = await postEntry(workspace, {
    branchId: payment.branchId,
    date,
    memo: `Refund of ${payment.number}`,
    series: "RF",
    source: { type: "refund", id },
    lines: [
      { accountId: debit, debit: amount, credit: 0, note: "" },
      { accountId: credit, debit: 0, credit: amount, note: "" },
    ],
  })
  await tx.insert(refunds).values({
    id,
    orgId: access.organisation.id,
    branchId: payment.branchId,
    paymentId,
    date,
    amount,
    accountId,
    entryId: entry.id,
    createdBy: access.user.id,
  })
  await tx
    .update(payments)
    .set({ used: sql`${payments.used} + ${amount}` })
    .where(eq(payments.id, paymentId))
  await record(workspace, payment, "refunded", [
    { field: "Amount", before: null, after: formatMoney(amount) },
  ])
}

/** For a refund that was entered by mistake. The advance is free again. */
export async function cancelRefund(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const [refund] = await tx
    .select()
    .from(refunds)
    .where(and(eq(refunds.orgId, access.organisation.id), eq(refunds.id, id)))
    .for("update")
  if (!refund) throw notFound("The refund")
  const payment = await lockPayment(workspace, refund.paymentId)
  checkMayRefund(workspace, payment)
  if (refund.cancelledAt) throw conflict("This refund was already cancelled.")
  const today = todayInIndia()
  const date = today < refund.date ? refund.date : today
  checkBooksOpen(workspace, date)
  await reverseEntry(workspace, refund.entryId, {
    date,
    memo: `Cancelled: refund of ${payment.number}`,
    source: { type: "refund.cancelled", id },
  })
  await tx.update(refunds).set({ cancelledAt: new Date() }).where(eq(refunds.id, id))
  await tx
    .update(payments)
    .set({ used: sql`${payments.used} - ${refund.amount}` })
    .where(eq(payments.id, payment.id))
  await record(workspace, payment, "refundCancelled")
}

/**
 * Paying a customer back takes the same trust as approving a payment, so that no advance can be
 * made up and paid out by one person.
 */
function checkMayRefund({ access }: Workspace, payment: Payment) {
  const right = payment.kind === "received" ? "payment.approve" : "receipt.add"
  if (!access.can(right, payment.branchId)) throw notAllowed()
}

const standingRefunds = (paymentId: string) =>
  and(eq(refunds.paymentId, paymentId), isNull(refunds.cancelledAt))

/** For a payment that bounced or was entered by mistake. Its invoices or bills open again. */
export async function cancelPayment(workspace: Workspace, id: string) {
  const payment = await lockPayment(workspace, id)
  checkMay(workspace, "delete", payment)
  if (payment.status !== "posted")
    throw conflict("Only a recorded payment can be cancelled.")
  if ((await workspace.tx.$count(refunds, standingRefunds(id))) > 0)
    throw conflict("Part of this was given back. Cancel the refund first.")
  const undone = await settledBy(workspace, { paymentId: id })
  const held = await deductionsOf(workspace, id)
  const locked = await lockDocuments(
    workspace,
    [...undone, ...held].map((one) => one.documentId)
  )
  const today = todayInIndia()
  const date = today < payment.date ? payment.date : today
  checkBooksOpen(workspace, date)
  await undoSettlements(workspace, undone)
  await cancelDeductionsOf(workspace, id, locked)
  await undoRounding(workspace, id, date)
  await reverseEntry(workspace, payment.entryId!, {
    date,
    memo: `Cancelled: ${payment.number}`,
    source: { type: payment.kind === "received" ? "receipt" : "payment", id },
  })
  await workspace.tx
    .update(payments)
    .set({ status: "cancelled", used: 0 })
    .where(eq(payments.id, id))
  await record(workspace, payment, "cancelled")
}

/** Uses an advance or a note for an open invoice or bill. The books already hold both. */
export async function applyCredit(
  workspace: Workspace,
  documentId: string,
  source: { paymentId: string } | { noteId: string },
  amount: Paise
) {
  const { tx, access } = workspace
  const payment =
    "paymentId" in source ? await lockPayment(workspace, source.paymentId) : null
  const locked = await lockDocuments(
    workspace,
    "noteId" in source ? [documentId, source.noteId] : [documentId]
  )
  const document = locked.get(documentId)!
  const facts = Object.values(KINDS).find((entry) => entry.settles === document.kind)
  if (!facts) throw notFound("The document")
  if (!access.can(`${facts.page}.add`, document.branchId)) throw notAllowed()

  const note = "noteId" in source ? locked.get(source.noteId)! : null
  const credit = payment
    ? {
        fits: KINDS[payment.kind] === facts && payment.status === "posted",
        left: payment.amount - payment.used,
        ...payment,
      }
    : {
        fits: note!.kind === facts.note && note!.status === "open",
        left: note!.total - note!.settled,
        ...note!,
      }
  if (!credit.fits || credit.contactId !== document.contactId)
    throw notFound("The credit")
  if (credit.branchId !== document.branchId)
    throw conflict("This credit belongs to another branch.")
  if (amount > credit.left)
    throw conflict(`Only ${formatMoney(credit.left)} of ${credit.number} is left.`)

  await settle(workspace, document, source, amount)
  if (note) await addSettled(tx, note.id, amount)
  else {
    await tx
      .update(payments)
      .set({ used: sql`${payments.used} + ${amount}` })
      .where(eq(payments.id, payment!.id))
  }
  await recordHistory(workspace, {
    action: "credit.used",
    entityType: document.kind,
    entityId: document.id,
    label: `${credit.number} for ${document.number}`,
    branchId: document.branchId,
    changes: [{ field: "Amount", before: null, after: formatMoney(amount) }],
  })
}

const setStopped = ({ tx }: Workspace, id: string) =>
  tx
    .update(payments)
    .set({ status: "stopped" })
    .where(and(eq(payments.id, id), eq(payments.status, "approval")))

export async function withdrawPayment(workspace: Workspace, id: string) {
  await withdrawRequest(workspace, "payment", id)
  const payment = await lockPayment(workspace, id)
  checkMay(workspace, "add", payment)
  await setStopped(workspace, id)
  await record(workspace, payment, "withdrawn")
}

registerApprovalSubject("payment", {
  sensitive: false,
  onApproved: async (workspace, id) => {
    const payment = await lockPayment(workspace, id)
    if (payment.status !== "approval") throw conflict("This payment is already finished.")
    await checkMoneyAccount(workspace, payment.accountId, payment.branchId)
    await post(workspace, payment)
  },
  onStopped: async (workspace, id) => {
    await setStopped(workspace, id)
  },
  describe: async (workspace, id) => {
    const payment = await loadPayment(workspace, id)
    const planned = await workspace.tx
      .select({
        id: documents.id,
        number: documents.number,
        reference: documents.reference,
      })
      .from(documents)
      .where(
        inArray(
          documents.id,
          payment.plan.map((entry) => entry.documentId)
        )
      )
    const used = sum(payment.plan.map((entry) => entry.amount))
    return {
      summary: `From ${payment.account}, dated ${formatDate(payment.date)}`,
      path: `${KINDS[payment.kind].path}?open=${id}`,
      details: [
        ...payment.plan.map((entry) => {
          const bill = planned.find((row) => row.id === entry.documentId)
          return {
            label: `Bill ${bill?.number}, their number ${bill?.reference}`,
            value: formatMoney(entry.amount),
          }
        }),
        ...(payment.amount > used
          ? [{ label: "Advance", value: formatMoney(payment.amount - used) }]
          : []),
      ],
    }
  },
})

// ---------- Reading ----------

export type PaymentSort = "date" | "amount" | "contact"

const SORT: Record<PaymentSort, SortColumn> = {
  date: { column: payments.date, type: "date" },
  amount: { column: payments.amount, type: "bigint" },
  contact: { column: contacts.name, type: "text" },
}

const listFields = {
  id: payments.id,
  kind: payments.kind,
  number: payments.number,
  date: payments.date,
  contactId: payments.contactId,
  contact: contacts.name,
  amount: payments.amount,
  used: payments.used,
  status: payments.status,
  reference: payments.reference,
  account: accounts.name,
  branch: branches.name,
}

export async function listPayments(
  workspace: Workspace,
  request: PageRequest<PaymentSort> & {
    kind: PaymentKind
    contactId?: string | null
    /** Only payments with money that is not used yet. */
    advances?: boolean | null
  }
) {
  const { tx, access } = workspace
  const page = pageAfter(request, SORT, payments.id, { field: "date", descending: true })
  const matches = and(
    eq(payments.orgId, access.organisation.id),
    eq(payments.kind, request.kind),
    whereAllowed(workspace, `${KINDS[request.kind].page}.view`, payments.branchId),
    request.contactId ? eq(payments.contactId, request.contactId) : undefined,
    request.advances
      ? and(eq(payments.status, "posted"), lt(payments.used, payments.amount))
      : undefined,
    request.search?.trim()
      ? sql`${payments.id} in (select find_payments(${request.kind}, ${searchPattern(request.search)}))`
      : undefined
  )
  const total = await countRows(tx, payments, matches)
  const rows = await tx
    .select({ ...listFields, sortValue: page.sortValue })
    .from(payments)
    .innerJoin(contacts, eq(contacts.id, payments.contactId))
    .innerJoin(accounts, eq(accounts.id, payments.accountId))
    .innerJoin(branches, eq(branches.id, payments.branchId))
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return page.finish(rows, total)
}

async function loadPayment({ tx, access }: Workspace, id: string) {
  const [payment] = await tx
    .select({
      ...listFields,
      branchId: payments.branchId,
      plan: payments.plan,
      createdBy: users.name,
    })
    .from(payments)
    .innerJoin(contacts, eq(contacts.id, payments.contactId))
    .innerJoin(accounts, eq(accounts.id, payments.accountId))
    .innerJoin(branches, eq(branches.id, payments.branchId))
    .leftJoin(users, eq(users.id, payments.createdBy))
    .where(and(eq(payments.orgId, access.organisation.id), eq(payments.id, id)))
  if (!payment) throw notFound("The payment")
  return { ...payment, createdBy: payment.createdBy ?? "Someone who left" }
}

export async function getPayment(workspace: Workspace, id: string) {
  const payment = await loadPayment(workspace, id)
  const { page } = KINDS[payment.kind]
  if (!workspace.access.can(`${page}.view`, payment.branchId))
    throw notFound("The payment")
  const usedFor = await workspace.tx
    .select({
      id: settlements.id,
      documentId: documents.id,
      number: documents.number,
      reference: documents.reference,
      amount: settlements.amount,
      undone: sql<boolean>`${settlements.undoneAt} is not null`,
    })
    .from(settlements)
    .innerJoin(documents, eq(documents.id, settlements.documentId))
    .where(eq(settlements.paymentId, id))
    .orderBy(settlements.id)
  const given = await workspace.tx
    .select({
      id: refunds.id,
      date: refunds.date,
      amount: refunds.amount,
      cancelled: sql<boolean>`${refunds.cancelledAt} is not null`,
    })
    .from(refunds)
    .where(eq(refunds.paymentId, id))
    .orderBy(refunds.id)
  const tds = sum((await deductionsOf(workspace, id)).map((one) => one.amount))
  return { ...payment, usedFor, refunds: given, tds }
}

/** What can be paid now: open invoices or bills of one contact, oldest first. */
export async function listOpenDocuments(
  workspace: Workspace,
  kind: PaymentKind,
  contactId: string
) {
  const { tx, access } = workspace
  return tx
    .select({
      id: documents.id,
      number: documents.number,
      reference: documents.reference,
      date: documents.date,
      dueDate: documents.dueDate,
      branchId: documents.branchId,
      branch: branches.name,
      total: documents.total,
      taxable: documents.taxable,
      open: sql<number>`(${documents.total} - ${documents.settled})::bigint`.mapWith(
        Number
      ),
    })
    .from(documents)
    .innerJoin(branches, eq(branches.id, documents.branchId))
    .where(
      and(
        eq(documents.orgId, access.organisation.id),
        eq(documents.kind, KINDS[kind].settles),
        eq(documents.contactId, contactId),
        eq(documents.status, "open"),
        lt(documents.settled, documents.total),
        whereAllowed(workspace, `${KINDS[kind].page}.view`, documents.branchId)
      )
    )
    .orderBy(documents.dueDate, documents.id)
    .limit(200)
}

/** Advances and notes of the same contact and branch that could reduce this document. */
export async function listCredits(workspace: Workspace, documentId: string) {
  const { tx, access } = workspace
  const [document] = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.orgId, access.organisation.id), eq(documents.id, documentId)))
  const kind = document?.kind === "invoice" ? "received" : "paid"
  const facts = KINDS[kind]
  if (!document || !access.can(`${facts.settles}.view`, document.branchId))
    throw notFound("The document")
  if (document.kind !== facts.settles || document.status !== "open") return []
  const advances = await tx
    .select({
      id: payments.id,
      number: payments.number,
      date: payments.date,
      left: sql<number>`(${payments.amount} - ${payments.used})::bigint`.mapWith(Number),
    })
    .from(payments)
    .where(
      and(
        eq(payments.kind, kind),
        eq(payments.contactId, document.contactId),
        eq(payments.branchId, document.branchId),
        eq(payments.status, "posted"),
        lt(payments.used, payments.amount)
      )
    )
    .orderBy(payments.id)
    .limit(50)
  const notes = await tx
    .select({
      id: documents.id,
      number: documents.number,
      date: documents.date,
      left: sql<number>`(${documents.total} - ${documents.settled})::bigint`.mapWith(
        Number
      ),
    })
    .from(documents)
    .where(
      and(
        eq(documents.kind, facts.note),
        eq(documents.contactId, document.contactId),
        eq(documents.branchId, document.branchId),
        eq(documents.status, "open"),
        lt(documents.settled, documents.total)
      )
    )
    .orderBy(documents.id)
    .limit(50)
  return [
    ...advances.map((advance) => ({ ...advance, type: "payment" as const })),
    ...notes.map((note) => ({ ...note, type: "note" as const })),
  ]
}
