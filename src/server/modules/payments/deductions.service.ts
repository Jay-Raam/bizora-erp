import "server-only"
import { randomUUID } from "node:crypto"
import { and, eq, isNull } from "drizzle-orm"
import { todayInIndia, type IsoDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import {
  DEDUCTION_LABELS,
  type DeductionKind,
  type DeductionValues,
} from "@/shared/trade/deduction"
import { contacts, deductions, settlements } from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import {
  lockDocuments,
  settle,
  undoSettlements,
  type Document,
} from "../documents/settling"
import { recordHistory } from "../history/record"
import {
  checkBooksOpen,
  postEntry,
  reverseEntry,
  systemAccount,
} from "../ledger/ledger.service"

/**
 * Parts of an invoice that are settled without money. Each has an entry of its own in the books
 * of the invoice's branch, so that it can be taken back by itself.
 */

type Deduction = typeof deductions.$inferSelect

/** TDS can be claimed back with the income tax. A bad debt is lost. */
const ACCOUNT: Record<DeductionKind, string> = {
  tds: "tds_receivable",
  badDebt: "bad_debts",
}

/**
 * Giving up money takes the same trust as approving a payment, so that nobody can keep what a
 * customer paid and write the invoice off.
 */
function checkMay(
  { access }: Workspace,
  kind: DeductionKind,
  doing: "add" | "delete",
  branchId: string
) {
  const right = kind === "badDebt" ? "payment.approve" : (`receipt.${doing}` as const)
  if (!access.can(right, branchId)) throw notAllowed()
}

const record = (
  workspace: Workspace,
  document: Document,
  what: string,
  { kind, amount }: Pick<Deduction, "kind" | "amount">
) =>
  recordHistory(workspace, {
    action: `deduction.${what}`,
    entityType: document.kind,
    entityId: document.id,
    label: document.number ?? "",
    branchId: document.branchId,
    changes: [
      {
        field: DEDUCTION_LABELS[kind],
        before: what === "cancelled" ? formatMoney(amount) : null,
        after: what === "cancelled" ? null : formatMoney(amount),
      },
    ],
  })

/** For an invoice that is locked and open for at least this much. */
export async function deduct(
  workspace: Workspace,
  document: Document,
  { kind, date, amount, note }: DeductionValues,
  paymentId: string | null = null
) {
  const { tx, access } = workspace
  if (date < document.date)
    throw new AppError("INVALID", "It cannot be before the invoice.", "date")
  checkBooksOpen(workspace, date)
  const [contact] = await tx
    .select({ name: contacts.name })
    .from(contacts)
    .where(eq(contacts.id, document.contactId))
  const id = randomUUID()
  const entry = await postEntry(workspace, {
    branchId: document.branchId,
    date,
    memo: `${DEDUCTION_LABELS[kind]}: ${document.number}, ${contact.name}`,
    series: "DD",
    source: { type: "deduction", id },
    lines: [
      {
        accountId: await systemAccount(workspace, ACCOUNT[kind]),
        debit: amount,
        credit: 0,
        note,
      },
      {
        accountId: await systemAccount(workspace, "receivables"),
        debit: 0,
        credit: amount,
        note: "",
      },
    ],
  })
  await tx.insert(deductions).values({
    id,
    orgId: access.organisation.id,
    branchId: document.branchId,
    documentId: document.id,
    paymentId,
    kind,
    date,
    amount,
    note,
    entryId: entry.id,
    createdBy: access.user.id,
  })
  await settle(workspace, document, { deductionId: id }, amount)
  await record(workspace, document, "added", { kind, amount })
}

/** Closes an invoice, or a part of it, that no money will come for. */
export async function recordDeduction(
  workspace: Workspace,
  documentId: string,
  values: DeductionValues
) {
  const document = (await lockDocuments(workspace, [documentId])).get(documentId)!
  if (document.kind !== "invoice") throw notFound("The invoice")
  checkMay(workspace, values.kind, "add", document.branchId)
  await deduct(workspace, document, values)
}

async function undo(
  workspace: Workspace,
  document: Document,
  deduction: Deduction,
  today: IsoDate
) {
  const { tx } = workspace
  const date = today < deduction.date ? deduction.date : today
  checkBooksOpen(workspace, date)
  await undoSettlements(
    workspace,
    await tx
      .select()
      .from(settlements)
      .where(and(eq(settlements.deductionId, deduction.id), isNull(settlements.undoneAt)))
  )
  await reverseEntry(workspace, deduction.entryId, {
    date,
    memo: `Cancelled: ${DEDUCTION_LABELS[deduction.kind]}, ${document.number}`,
    source: { type: "deduction", id: deduction.id },
  })
  await tx
    .update(deductions)
    .set({ cancelledAt: new Date() })
    .where(eq(deductions.id, deduction.id))
  await record(workspace, document, "cancelled", deduction)
}

/** For one entered by mistake, or a customer who pays after all. The invoice opens again. */
export async function cancelDeduction(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const find = () =>
    tx
      .select()
      .from(deductions)
      .where(and(eq(deductions.orgId, access.organisation.id), eq(deductions.id, id)))
  const [seen] = await find()
  if (!seen) throw notFound("This")
  checkMay(workspace, seen.kind, "delete", seen.branchId)
  // The invoice first, in the same order as everywhere.
  const locked = await lockDocuments(workspace, [seen.documentId])
  const [deduction] = await find().for("update")
  if (deduction.cancelledAt) throw new AppError("CONFLICT", "This was already cancelled.")
  await undo(workspace, locked.get(seen.documentId)!, deduction, todayInIndia())
}

/** The TDS that came with a payment, when the payment is cancelled. Its invoices are locked. */
export async function cancelDeductionsOf(
  workspace: Workspace,
  paymentId: string,
  locked: Map<string, Document>
) {
  for (const deduction of await deductionsOf(workspace, paymentId))
    await undo(workspace, locked.get(deduction.documentId)!, deduction, todayInIndia())
}

export const deductionsOf = ({ tx }: Workspace, paymentId: string) =>
  tx
    .select()
    .from(deductions)
    .where(and(eq(deductions.paymentId, paymentId), isNull(deductions.cancelledAt)))
    .orderBy(deductions.id)
