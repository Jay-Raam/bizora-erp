import "server-only"
import { eq } from "drizzle-orm"
import { formatDate } from "@/shared/dates"
import { formatMoney, formatQuantity } from "@/shared/money"
import type { DocumentValues } from "@/shared/trade/document.schema"
import { ONE } from "@/shared/trade/units"
import { documentLines, documents } from "../../db/schema"
import { AppError } from "../../errors"
import type { Workspace } from "../access/workspace"
import { requestApproval } from "../approvals/approvals.service"
import { isFiled, whileMonthOpen } from "../gst/tax-month"
import { findChanges } from "../history/record"
import { findShipTo } from "../organisation/profile.service"
import {
  conflict,
  describe,
  findDerived,
  LABELS,
  lockFor,
  price,
  record,
  savingReference,
  titleOf,
} from "./handling"
import { hasExtraCosts } from "../stock/extra-costs.service"
import { loadLines, movedBefore, repostBill } from "./posting"
import type { PricingLine } from "./pricing"
import { findTds } from "../tds/work-out"
import type { Document } from "./settling"

/**
 * How much of an issued order or bill may still change:
 * "all" the items and amounts, "rates" but not items or quantities, "paper" only what is
 * written beside the figures, "notes" only the due date and the note.
 */
export type EditLevel = "all" | "rates" | "paper" | "notes"

/** Null when nothing may change. */
export async function editLock(
  workspace: Workspace,
  document: Document
): Promise<{ level: EditLevel; why: string } | null> {
  const isOrder = document.kind === "purchaseOrder"
  if (!isOrder && document.kind !== "bill") return null
  if (document.status !== "open" && !(isOrder && document.status === "closed"))
    return null
  const only = (level: EditLevel, why: string) => ({ level, why })
  if (isOrder) {
    if (await findDerived(workspace, document.id))
      return only(
        "notes",
        "A goods receipt or bill was made from this order, so only the due date and the note can change."
      )
    return document.status === "open" ? only("all", "") : null
  }
  const gstin = document.buyer?.gstin ?? null
  if (await isFiled(workspace, gstin, "GSTR-3B", document.taxPeriod))
    return only(
      "notes",
      "The GST return that holds this bill is filed, so only the due date and the note can change."
    )
  const { closedThrough } = workspace.access.organisation
  if (closedThrough && document.date <= closedThrough)
    return only(
      "notes",
      `The books are closed for ${formatDate(document.date)}, so only the due date and the note can change.`
    )
  if (await hasExtraCosts(workspace, document.id))
    return only(
      "paper",
      "Freight of this bill is in the cost of goods, so its items and amounts stay. Take it back first."
    )
  if (document.settled > document.tds || (await findDerived(workspace, document.id)))
    return only("paper", "This bill is paid or reduced, so its items and amounts stay.")
  if (await movedBefore(workspace, document))
    return only(
      "rates",
      "This bill was made from a goods receipt, so its items and quantities stay."
    )
  return only("all", "")
}

type Line = Awaited<ReturnType<typeof loadLines>>[number]
type Priced = Awaited<ReturnType<typeof price>>

const facts = (line: Line | Priced["lines"][number]) => [
  line.itemId,
  line.accountId,
  line.description,
  line.hsn,
  line.quantity,
  line.perUnit,
  line.batch,
  line.expiresOn,
  line.rate,
  line.discount,
  line.gstRate,
  line.taxable,
  line.cgst,
  line.sgst,
  line.igst,
]

/** What of the typed values counts, and what the figures become. Locked fields stay. */
async function prepare(
  workspace: Workspace,
  document: Document,
  level: EditLevel,
  typed: DocumentValues
) {
  const old = await loadLines(workspace, document.id)
  const freeOrder = document.kind === "purchaseOrder" && level === "all"
  const header = {
    date: freeOrder ? typed.date : document.date,
    dueDate: typed.dueDate,
    reference: level === "notes" ? document.reference : typed.reference,
    notes: typed.notes,
    shipToId: freeOrder ? (typed.shipToId ?? null) : document.shipToId,
    reverseCharge: freeOrder ? typed.reverseCharge : document.reverseCharge,
    tdsKind:
      document.kind === "bill" &&
      (level === "all" || level === "rates") &&
      typed.tdsKind !== undefined
        ? typed.tdsKind
        : document.tdsKind,
  }
  if (header.dueDate < header.date)
    throw new AppError("INVALID", "This is before the document's own date.", "dueDate")
  if (document.kind === "bill" && header.reference === "")
    throw new AppError("INVALID", "Enter the vendor's own bill number.", "reference")

  // A bill that is corrected keeps the size that its boxes had.
  let lines: PricingLine[] | null =
    level === "all"
      ? typed.lines.map((line) => ({
          ...line,
          perUnit: old.find(
            (one) =>
              one.itemId === line.itemId && one.unit === line.unit && one.perUnit !== ONE
          )?.perUnit,
        }))
      : null
  if (level === "rates") {
    const same =
      typed.lines.length === old.length &&
      typed.lines.every(
        (line, index) =>
          line.itemId === old[index].itemId &&
          line.quantity === old[index].quantity &&
          // An empty unit means the one it is counted in.
          (line.unit || old[index].baseUnit || old[index].unit) === old[index].unit
      )
    if (!same)
      throw conflict(
        "The items and quantities of this bill come from its goods receipt and cannot change."
      )
    lines = old.map((line, index) => ({
      itemId: line.itemId,
      accountId: line.accountId,
      description: line.description,
      hsn: line.hsn,
      quantity: line.quantity,
      unit: line.unit,
      perUnit: line.perUnit,
      batch: line.batch,
      expiresOn: line.expiresOn,
      rate: typed.lines[index].rate,
      discount: typed.lines[index].discount,
      gstRate: line.itemId ? line.gstRate : typed.lines[index].gstRate,
    }))
  }
  let priced: Priced | null = lines
    ? await price(workspace, document.kind as "bill", { ...document, ...header, lines })
    : null
  // The same figures again need no new entry in the books, and no approval.
  if (
    priced &&
    header.reverseCharge === document.reverseCharge &&
    header.tdsKind === document.tdsKind &&
    JSON.stringify(priced.lines.map(facts)) === JSON.stringify(old.map(facts))
  )
    priced = null
  return { header, priced, old }
}

const itemsText = (lines: (Line | Priced["lines"][number])[]) =>
  lines
    .map(
      (line) =>
        `${formatQuantity(line.quantity)} x ${line.description} at ${formatMoney(line.rate)}`
    )
    .join("; ")

async function apply(
  workspace: Workspace,
  document: Document,
  { header, priced, old }: Awaited<ReturnType<typeof prepare>>
) {
  const { tx, access } = workspace
  const shipTo =
    header.shipToId === document.shipToId
      ? document.shipTo
      : header.shipToId
        ? await findShipTo(workspace, header.shipToId)
        : null
  const tds =
    priced && document.kind === "bill"
      ? await findTds(
          workspace,
          {
            contactId: document.contactId,
            date: document.date,
            tdsKind: header.tdsKind,
            ...priced.header,
          },
          document.id
        )
      : null
  let after = document
  const write = async () => {
    const [row] = await savingReference(() =>
      whileMonthOpen(() =>
        tx
          .update(documents)
          .set({
            ...header,
            shipTo,
            ...priced?.header,
            ...(tds && { ...tds, settled: document.settled - document.tds + tds.tds }),
            pendingChange: null,
            revision: document.revision + 1,
            version: document.version + 1,
          })
          .where(eq(documents.id, document.id))
          .returning()
      )
    )
    if (priced) {
      await tx.delete(documentLines).where(eq(documentLines.documentId, document.id))
      await tx.insert(documentLines).values(
        priced.lines.map((line) => ({
          ...line,
          orgId: access.organisation.id,
          documentId: document.id,
        }))
      )
    }
    after = row
    return row
  }
  if (priced && document.kind === "bill")
    await repostBill(workspace, document, old, write)
  else await write()

  const changes = findChanges(
    { ...LABELS, notes: "Note", items: "Items" },
    { ...describe(document), notes: document.notes, items: itemsText(old) },
    {
      ...describe(after),
      notes: after.notes,
      items: itemsText(priced ? priced.lines : old),
    }
  )
  if (changes.length > 0) await record(workspace, after, "changed", changes)
}

/** Changes an issued order or bill. True when the change now waits for approval. */
export async function editDocument(
  workspace: Workspace,
  id: string,
  values: DocumentValues
): Promise<boolean> {
  const document = await lockFor(workspace, "edit", id)
  if (document.pendingChange)
    throw conflict("A change is already waiting for approval. Take it back first.")
  const lock = await editLock(workspace, document)
  if (!lock) throw conflict("This can no longer be changed.")
  const change = await prepare(workspace, document, lock.level, values)
  const { priced } = change
  if (
    priced &&
    (await requestApproval(workspace, {
      kind: document.kind as "bill" | "purchaseOrder",
      subjectId: id,
      subjectVersion: document.version + 1,
      branchId: document.branchId,
      title: `Change to ${await titleOf(workspace, document)}`,
      amount: priced.header.total,
    }))
  ) {
    await workspace.tx
      .update(documents)
      .set({
        version: document.version + 1,
        pendingChange: {
          values,
          level: lock.level,
          total: priced.header.total,
          lines: priced.lines.map((line) => ({
            label:
              `${line.description}, ${formatQuantity(line.quantity)} ${line.unit}`.trim(),
            value: formatMoney(line.taxable),
          })),
        },
      })
      .where(eq(documents.id, id))
    return true
  }
  await apply(workspace, document, change)
  return false
}

export async function approveChange(workspace: Workspace, document: Document) {
  const pending = document.pendingChange!
  const lock = await editLock(workspace, document)
  if (lock?.level !== pending.level)
    throw conflict(
      "This has been paid, received or locked since. Reject it, and send the change again."
    )
  await apply(
    workspace,
    document,
    await prepare(workspace, document, lock.level, pending.values)
  )
}
