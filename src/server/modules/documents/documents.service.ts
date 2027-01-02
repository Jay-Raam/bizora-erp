import "server-only"
import { and, eq, inArray, notInArray, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { addDays, formatDate, todayInIndia } from "@/shared/dates"
import { addAmounts, formatRate, lastDayToReduceGst } from "@/shared/gst"
import { formatMoney, formatQuantity, shareOf } from "@/shared/money"
import {
  DOCUMENT_KINDS,
  isNote,
  movesGoods,
  type DocumentKind,
} from "@/shared/trade/document-kinds"
import type { DocumentValues, NoteValues } from "@/shared/trade/document.schema"
import { hasParts } from "@/shared/trade/order-parts"
import { ONE, piecesOf, rateOfPiece } from "@/shared/trade/units"
import { documentLines, documents, type DocumentStatus } from "../../db/schema"
import { AppError } from "../../errors"
import type { Workspace } from "../access/workspace"
import {
  checkMay,
  conflict,
  describe,
  findDerived,
  GONE,
  LABELS,
  labelOf,
  lockFor,
  price,
  record,
  savingReference,
  titleOf,
} from "./handling"
import { isOrderDone, leftOnOrders } from "./parts"
import { approveChange } from "./revising"
import { requestApproval, withdrawRequest } from "../approvals/approvals.service"
import { registerApprovalSubject } from "../approvals/subjects"
import { checkCreditLimit, findOpenContact } from "../contacts/contacts.service"
import { whileMonthOpen } from "../gst/tax-month"
import { findChanges } from "../history/record"
import { checkBooksOpen } from "../ledger/ledger.service"
import { hasExtraCosts } from "../stock/extra-costs.service"
import { findTds, tdsKindOf, updateTds } from "../tds/work-out"
import { findShipTo } from "../organisation/profile.service"
import {
  issueDocument,
  loadLines,
  movedBefore,
  stockLines,
  unpostDocument,
} from "./posting"
import {
  addSettled,
  lockDocuments,
  settle,
  settledBy,
  undoSettlements,
  type Document,
} from "./settling"

/** Nothing is owed or ordered from anybody else by these. */
const needsNoApproval = (
  kind: DocumentKind
): kind is "quote" | "salesOrder" | "deliveryChallan" | "goodsReceipt" =>
  kind === "quote" || kind === "salesOrder" || movesGoods(kind)

// ---------- Drafts ----------

export type WritableKind = Exclude<DocumentKind, "creditNote" | "debitNote">

/** Leave the id out for a new draft. */
export async function saveDocument(
  workspace: Workspace,
  kind: WritableKind,
  id: string | null,
  values: DocumentValues
): Promise<string> {
  const { tx, access } = workspace
  checkMay(workspace, id ? "edit" : "add", kind, values.branchId)
  const before = id ? await lockFor(workspace, "edit", id) : null
  if (before && (before.kind !== kind || before.status !== "draft"))
    throw conflict("Only a draft can be changed.")
  const { lines, header } = await price(workspace, kind, values)
  const { branchId, contactId, date, dueDate, reference, notes } = values
  const shipToId = kind === "purchaseOrder" ? (values.shipToId ?? null) : null
  // Written down as text already now, so that the draft shows where the goods will go.
  const shipTo = shipToId ? await findShipTo(workspace, shipToId) : null
  const tdsKind = kind === "bill" ? await tdsKindOf(workspace, values) : null
  const row = {
    ...(await findTds(workspace, { contactId, date, tdsKind, ...header }, id)),
    branchId,
    contactId,
    date,
    dueDate,
    reference,
    notes,
    shipToId,
    shipTo,
    ...header,
  }

  const [after] = await savingReference(() =>
    before
      ? tx
          .update(documents)
          .set({ ...row, version: before.version + 1 })
          .where(eq(documents.id, before.id))
          .returning()
      : tx
          .insert(documents)
          .values({
            ...row,
            kind,
            orgId: access.organisation.id,
            createdBy: access.user.id,
          })
          .returning()
  )
  if (before) {
    await tx.delete(documentLines).where(eq(documentLines.documentId, before.id))
  }
  await tx.insert(documentLines).values(
    lines.map((line) => ({
      ...line,
      orgId: access.organisation.id,
      documentId: after.id,
    }))
  )
  const changes = findChanges(LABELS, before ? describe(before) : {}, describe(after))
  if (changes.length > 0)
    await record(workspace, after, before ? "changed" : "created", changes)
  return after.id
}

export async function discardDocument(workspace: Workspace, id: string) {
  const document = await lockFor(workspace, "delete", id)
  if (document.status !== "draft") throw conflict("Only a draft can be discarded.")
  await setStatus(workspace, id, "discarded")
  await record(workspace, document, "discarded")
}

const setStatus = async ({ tx }: Workspace, id: string, status: DocumentStatus) =>
  tx.update(documents).set({ status }).where(eq(documents.id, id))

// ---------- Issuing ----------

/** Sends a draft for approval, or issues it when no rule covers it. */
export async function submitDocument(
  workspace: Workspace,
  id: string
): Promise<DocumentStatus> {
  const document = await lockWithSource(workspace, id)
  checkMay(workspace, "add", document.kind, document.branchId)
  if (document.status !== "draft") throw conflict("This was already sent.")
  return submit(workspace, document)
}

/** A note also changes its invoice, so both are held. */
async function lockWithSource(workspace: Workspace, id: string): Promise<Document> {
  const [found] = await workspace.tx
    .select({ sourceId: documents.sourceId })
    .from(documents)
    .where(eq(documents.id, id))
  const ids = found?.sourceId ? [id, found.sourceId] : [id]
  return (await lockDocuments(workspace, ids)).get(id)!
}

async function submit(workspace: Workspace, document: Document): Promise<DocumentStatus> {
  await checkReady(workspace, document)
  const kind = document.kind as DocumentKind
  const waits =
    !needsNoApproval(kind) &&
    (await requestApproval(workspace, {
      kind,
      subjectId: document.id,
      subjectVersion: document.version,
      branchId: document.branchId,
      title: await titleOf(workspace, document),
      amount: document.total,
    }))
  if (waits) {
    await setStatus(workspace, document.id, "approval")
    return "approval"
  }
  await issue(workspace, document)
  return "open"
}

/** Checked when it is sent and again when it is issued, because days may lie between. */
async function checkReady(workspace: Workspace, document: Document) {
  const kind = document.kind as DocumentKind
  if (DOCUMENT_KINDS[kind].posts || movesGoods(kind))
    checkBooksOpen(workspace, document.date)
  await checkGoods(workspace, document)
  if (kind === "invoice" || kind === "deliveryChallan")
    await checkCreditLimit(workspace, document.contactId, document.total)
  if (kind === "bill" && document.reference === "")
    throw new AppError("INVALID", "Enter the vendor's own bill number.", "reference")
  if (isNote(kind)) return
  const lines = await loadLines(workspace, document.id)
  const { header } = await price(workspace, kind, { ...document, lines })
  const same = (["taxable", "cgst", "sgst", "igst", "total"] as const).every(
    (key) => header[key] === document[key]
  )
  if (same) return
  throw conflict(
    "The GST for this changed since it was written, because an item, a GSTIN or a state was changed. Open it, check the total and save it again."
  )
}

/** Goods receipts and challans hold counted goods only, and what follows holds exactly those. */
async function checkGoods(workspace: Workspace, document: Document) {
  const received = await movedBefore(workspace, document)
  const kind = document.kind as DocumentKind
  if (!movesGoods(kind) && !received) return
  const lines = await loadLines(workspace, document.id)
  const counted = await stockLines(workspace, lines)
  if (!received) {
    if (counted.length === lines.length) return
    throw new AppError(
      "INVALID",
      `A ${DOCUMENT_KINDS[kind].label.toLowerCase()} holds only goods that are counted in stock.`
    )
  }
  const quantities = (list: typeof lines) => {
    const byItem = new Map<string, number>()
    for (const line of list)
      byItem.set(line.itemId!, (byItem.get(line.itemId!) ?? 0) + piecesOf(line))
    return JSON.stringify([...byItem].sort())
  }
  if (quantities(counted) !== quantities(received))
    throw conflict(
      kind === "bill"
        ? "The bill of a goods receipt has the same goods and quantities. Receive more goods on another receipt."
        : "The invoice of a delivery challan has the same goods and quantities. Send more goods on another challan."
    )
}

async function issue(workspace: Workspace, draft: Document) {
  // Other bills of this vendor may have been issued since it was written.
  const document =
    draft.kind === "bill" ? { ...draft, ...(await updateTds(workspace, draft)) } : draft
  const issued = await issueDocument(workspace, document)
  await record(workspace, issued, "issued", [
    { field: "Number", before: null, after: issued.number },
    { field: "Total", before: null, after: formatMoney(issued.total) },
  ])
  if (!issued.sourceId) return
  const source = (await lockDocuments(workspace, [issued.sourceId])).get(issued.sourceId)!
  if (!isNote(issued.kind as DocumentKind)) {
    // An order waits until all of its goods went on.
    const isDone =
      !hasParts(source.kind as DocumentKind) || (await isOrderDone(workspace, source.id))
    if (source.status === "open" && isDone)
      await setStatus(workspace, source.id, "closed")
    return
  }
  // A note first reduces its own invoice. The rest stays free for others.
  const amount = Math.min(issued.total, source.total - source.settled)
  if (amount === 0 || source.status !== "open") return
  await settle(workspace, source, { noteId: issued.id }, amount)
  await addSettled(workspace.tx, issued.id, amount)
}

/** Takes a document back from approval, to change it. */
export async function withdrawDocument(
  workspace: Workspace,
  kind: DocumentKind,
  id: string
) {
  if (needsNoApproval(kind)) throw conflict("These do not need approval.")
  // The request is locked before the document, in the same order as when it is decided.
  await withdrawRequest(workspace, kind, id)
  const document = await lockFor(workspace, "add", id)
  // For an issued one, only the change that was asked for is taken back.
  if (document.status === "approval") await setStatus(workspace, id, "draft")
  else
    await workspace.tx
      .update(documents)
      .set({ pendingChange: null })
      .where(eq(documents.id, id))
  await record(workspace, document, "withdrawn")
}

// ---------- After issuing ----------

/** Says that a quote or order will not go further. */
export async function closeDocument(workspace: Workspace, id: string) {
  const document = await lockFor(workspace, "delete", id)
  const { posts } = DOCUMENT_KINDS[document.kind as DocumentKind]
  if (posts || movesGoods(document.kind as DocumentKind) || document.status !== "open")
    throw conflict("Only an open quote or order can be closed.")
  await setStatus(workspace, id, "closed")
  await record(workspace, document, "closed")
}

/** Cancels an issued document. Its number stays used, as the law wants. */
export async function cancelDocument(workspace: Workspace, id: string) {
  const usedFor = await settledBy(workspace, { noteId: id })
  const order = await findOrderOf(workspace, id)
  const locked = await lockDocuments(workspace, [
    id,
    ...(order ? [order] : []),
    ...usedFor.map((settlement) => settlement.documentId),
  ])
  const document = locked.get(id)!
  // One that was closed by hand, with goods still open, stays closed.
  const wasDone =
    order !== null &&
    locked.get(order)!.status === "closed" &&
    (await isOrderDone(workspace, order))
  checkMay(workspace, "delete", document.kind, document.branchId)
  if (document.status !== "open")
    throw conflict("Only an issued document can be cancelled.")
  const label = labelOf(document.kind).toLowerCase()
  if (document.pendingChange)
    throw conflict("A change is waiting for approval. Take it back first.")
  if (isNote(document.kind as DocumentKind)) {
    const now = await settledBy(workspace, { noteId: id })
    if (now.length !== usedFor.length) throw conflict("This was just changed. Try again.")
    await undoSettlements(workspace, now)
    await addSettled(workspace.tx, id, -document.settled)
  } else {
    if (document.settled > document.tds)
      throw conflict(`This ${label} is already paid or reduced. Cancel that first.`)
    if (await findDerived(workspace, id))
      throw conflict(`Another document was made from this ${label}. Cancel that first.`)
    if (await hasExtraCosts(workspace, id))
      throw conflict(
        "Freight of this bill is in the cost of goods. Take that back first."
      )
  }
  await unpostDocument(workspace, document, todayInIndia())
  await whileMonthOpen(() => setStatus(workspace, id, "cancelled"))
  // Without its bill or invoice, the receipt or challan waits for one again.
  if (await movedBefore(workspace, document))
    await setStatus(workspace, document.sourceId!, "open")
  if (order && wasDone && !(await isOrderDone(workspace, order)))
    await setStatus(workspace, order, "open")
  await record(workspace, document, "cancelled")
}

/** The order that this was made from, if any. */
async function findOrderOf({ tx }: Workspace, id: string): Promise<string | null> {
  const source = alias(documents, "source")
  const [found] = await tx
    .select({ id: source.id })
    .from(documents)
    .innerJoin(source, eq(source.id, documents.sourceId))
    .where(
      and(eq(documents.id, id), inArray(source.kind, ["salesOrder", "purchaseOrder"]))
    )
  return found?.id ?? null
}

/** Makes the draft of what comes next, such as the invoice of a quote or the bill of an order. */
export async function convertDocument(
  workspace: Workspace,
  id: string,
  to?: DocumentKind | null
): Promise<string> {
  const { tx, access } = workspace
  const source = await lockFor(workspace, "view", id)
  const next: readonly DocumentKind[] =
    DOCUMENT_KINDS[source.kind as DocumentKind].becomes
  const kind = (to ?? next[0]) as WritableKind | undefined
  if (!kind || !next.includes(kind) || !["open", "closed"].includes(source.status))
    throw conflict("Only an issued quote or order can go further.")
  const inParts = hasParts(source.kind as DocumentKind) && source.status === "open"
  if (!inParts && (await findDerived(workspace, id)))
    throw conflict("Another document was already made from this.")
  const contact = await findOpenContact(
    workspace,
    source.contactId,
    DOCUMENT_KINDS[kind].side,
    source.branchId
  )
  const today = todayInIndia()
  const lines = await linesToGoOn(workspace, source, kind, inParts)
  const draftId = await saveDocument(workspace, kind, null, {
    ...source,
    date: today,
    dueDate: addDays(today, contact.termsDays),
    reference: "",
    tdsKind: contact.tdsKind,
    lines,
  })
  await tx
    .update(documents)
    .set({ sourceId: id })
    .where(and(eq(documents.id, draftId), eq(documents.orgId, access.organisation.id)))
  return draftId
}

/** What is left of an order. Only counted goods can go on a challan or a receipt. */
async function linesToGoOn(
  workspace: Workspace,
  source: Document,
  kind: WritableKind,
  inParts: boolean
) {
  const all = await loadLines(workspace, source.id)
  const left = inParts ? await leftOnOrders(workspace, [source.id]) : null
  const open = all.flatMap((line) => {
    const pieces = left ? (left.get(line.id)?.pieces ?? 0) : piecesOf(line)
    if (pieces === 0) return []
    if (pieces === piecesOf(line)) return [line]
    // Whole boxes stay boxes. An opened one goes on in pieces.
    return pieces % line.perUnit === 0
      ? [{ ...line, quantity: (pieces / line.perUnit) * ONE }]
      : [
          {
            ...line,
            quantity: pieces,
            rate: rateOfPiece(line.rate, line.perUnit),
            unit: line.baseUnit,
            perUnit: ONE,
          },
        ]
  })
  if (open.length === 0)
    throw conflict("Everything on this order is on another document already.")
  if (!movesGoods(kind)) return open
  const goods = await stockLines(workspace, open)
  if (goods.length === 0)
    throw conflict(
      `What is left here is not counted in stock, so it needs no ${labelOf(kind).toLowerCase()}.`
    )
  return goods
}

// ---------- Credit and debit notes ----------

/** Takes back part of an invoice or bill, at the same rates and taxes as it had. */
export async function createNote(
  workspace: Workspace,
  sourceId: string,
  values: NoteValues
): Promise<{ id: string; status: DocumentStatus }> {
  const { tx, access } = workspace
  const source = await lockFor(workspace, "view", sourceId)
  const kind = { invoice: "creditNote", bill: "debitNote" }[source.kind]
  if (!kind || source.status !== "open")
    throw conflict("Only an issued invoice or bill can be reduced.")
  checkMay(workspace, "add", kind, source.branchId)
  if (values.date < source.date) {
    throw new AppError("INVALID", "A note cannot be dated before its invoice.", "date")
  }
  const hasTax = source.cgst + source.sgst + source.igst > 0
  const lastDay = lastDayToReduceGst(source.date)
  if (hasTax && values.date > lastDay) {
    throw new AppError(
      "INVALID",
      `The GST of this document could be reduced only until ${formatDate(lastDay)}. Ask your accountant how to record this.`,
      "date"
    )
  }

  const lines = await takeBackLines(workspace, sourceId, values.lines)
  const { taxable, cgst, sgst, igst, tax } = addAmounts(lines)
  const [note] = await tx
    .insert(documents)
    .values({
      orgId: access.organisation.id,
      branchId: source.branchId,
      kind,
      contactId: source.contactId,
      date: values.date,
      dueDate: values.date,
      placeOfSupply: source.placeOfSupply,
      reverseCharge: source.reverseCharge,
      returnsStock: values.returnsStock,
      notes: values.reason,
      taxable,
      cgst,
      sgst,
      igst,
      total: source.reverseCharge ? taxable : taxable + tax,
      sourceId,
      createdBy: access.user.id,
    })
    .returning()
  await tx.insert(documentLines).values(
    lines.map((line, index) => ({
      ...line,
      orgId: access.organisation.id,
      documentId: note.id,
      lineNumber: index + 1,
    }))
  )
  await record(workspace, note, "created", [
    { field: "For", before: null, after: source.number },
    { field: "Reason", before: null, after: values.reason },
    { field: "Total", before: null, after: formatMoney(note.total) },
  ])
  return { id: note.id, status: await submit(workspace, note) }
}

/**
 * Works out each part from everything taken back so far. After the last piece the notes add up
 * to the invoice exactly, with no paise left from rounding.
 */
async function takeBackLines(
  workspace: Workspace,
  sourceId: string,
  wanted: NoteValues["lines"]
) {
  const sourceLines = await loadLines(workspace, sourceId)
  const taken = await quantitiesTakenBack(workspace, sourceId)
  return wanted.map(({ lineId, quantity }) => {
    const line = sourceLines.find((entry) => entry.id === lineId)
    if (!line) throw new AppError("NOT_FOUND", "One of the lines was not found.")
    const before = taken.get(lineId) ?? 0
    const after = before + quantity
    taken.set(lineId, after)
    if (after > line.quantity) {
      throw conflict(
        `Only ${formatQuantity(line.quantity - before)} of ${line.description} is left to take back.`
      )
    }
    const part = (amount: number) =>
      shareOf(amount, after, line.quantity) - shareOf(amount, before, line.quantity)
    const { itemId, accountId, description, hsn, rate, discount, gstRate } = line
    const { unit, perUnit, baseUnit } = line
    return {
      itemId,
      accountId,
      description,
      hsn,
      unit,
      perUnit,
      baseUnit,
      rate,
      discount,
      gstRate,
      quantity,
      taxable: part(line.taxable),
      cgst: part(line.cgst),
      sgst: part(line.sgst),
      igst: part(line.igst),
      cost: part(line.cost),
      sourceLineId: lineId,
    }
  })
}

/** How much of each line is already in notes that are still valid. */
export async function quantitiesTakenBack({ tx }: Workspace, sourceId: string) {
  const rows = await tx
    .select({
      lineId: documentLines.sourceLineId,
      quantity: sql<number>`sum(${documentLines.quantity})`.mapWith(Number),
    })
    .from(documentLines)
    .innerJoin(documents, eq(documents.id, documentLines.documentId))
    .where(and(eq(documents.sourceId, sourceId), notInArray(documents.status, GONE)))
    .groupBy(documentLines.sourceLineId)
  return new Map(rows.flatMap((row) => (row.lineId ? [[row.lineId, row.quantity]] : [])))
}

// ---------- Approval ----------

for (const kind of [
  "invoice",
  "creditNote",
  "purchaseOrder",
  "bill",
  "debitNote",
] as const) {
  registerApprovalSubject(kind, {
    sensitive: false,
    onApproved: async (workspace, id, version) => {
      const document = await lockWithSource(workspace, id)
      if (document.pendingChange) {
        if (document.version !== version)
          throw conflict("This has changed since it was sent. It has to be sent again.")
        return approveChange(workspace, document)
      }
      if (document.status !== "approval" || document.version !== version) {
        throw conflict("This has changed since it was sent. It has to be sent again.")
      }
      await checkReady(workspace, document)
      await issue(workspace, document)
    },
    onStopped: async (workspace, id) => {
      await workspace.tx
        .update(documents)
        .set({ status: "draft" })
        .where(and(eq(documents.id, id), eq(documents.status, "approval")))
      await workspace.tx
        .update(documents)
        .set({ pendingChange: null })
        .where(eq(documents.id, id))
    },
    describe: async (workspace, id) => {
      const [document] = await workspace.tx
        .select()
        .from(documents)
        .where(inArray(documents.id, [id]))
      const path = `${DOCUMENT_KINDS[kind].path}/${id}`
      const change = document.pendingChange
      if (change)
        return {
          summary: `A change to ${document.number}, which is issued`,
          path,
          details: [
            ...change.lines,
            {
              label: "Total",
              value: formatMoney(change.total),
              before: formatMoney(document.total),
            },
          ],
        }
      const lines = await loadLines(workspace, id)
      const tax = document.cgst + document.sgst + document.igst
      return {
        summary: `${lines.length} ${lines.length === 1 ? "line" : "lines"}, dated ${formatDate(document.date)}`,
        path,
        details: [
          ...lines.map((line) => ({
            label:
              `${line.description}, ${formatQuantity(line.quantity)} ${line.unit}`.trim(),
            value: `${formatMoney(line.taxable)} + ${formatRate(line.gstRate)} GST`,
          })),
          { label: "GST", value: formatMoney(tax) },
          { label: "Total", value: formatMoney(document.total) },
        ],
      }
    },
  })
}
