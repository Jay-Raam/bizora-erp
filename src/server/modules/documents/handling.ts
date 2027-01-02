import "server-only"
import { and, eq, notInArray } from "drizzle-orm"
import { formatDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { stateName } from "@/shared/india"
import { rightFor } from "@/shared/permissions"
import { DOCUMENT_KINDS, type DocumentKind } from "@/shared/trade/document-kinds"
import type { DocumentValues } from "@/shared/trade/document.schema"
import { contacts, documents, type DocumentStatus } from "../../db/schema"
import { AppError, isUniqueViolation, notAllowed } from "../../errors"
import type { Workspace } from "../access/workspace"
import { findOpenContact } from "../contacts/contacts.service"
import { findChanges, recordHistory } from "../history/record"
import { findBranch } from "../organisation/organisation.service"
import { priceDocument, type PricingLine } from "./pricing"
import { lockDocuments, type Document } from "./settling"

export type Doing = "view" | "add" | "edit" | "delete"

export function checkMay(
  { access }: Workspace,
  doing: Doing,
  kind: string,
  branchId: string
) {
  const right = rightFor(kind as DocumentKind, doing)
  if (!right || !access.can(right, branchId)) throw notAllowed()
}

/** Finds one document that the person may do this with, and holds it until it is done. */
export async function lockFor(
  workspace: Workspace,
  doing: Doing,
  id: string
): Promise<Document> {
  const document = (await lockDocuments(workspace, [id])).get(id)!
  checkMay(workspace, doing, document.kind, document.branchId)
  return document
}

export const conflict = (message: string) => new AppError("CONFLICT", message)
export const labelOf = (kind: string) => DOCUMENT_KINDS[kind as DocumentKind].label

export async function record(
  workspace: Workspace,
  document: Document,
  action: string,
  changes = findChanges({}, {}, {})
) {
  const [contact] = await workspace.tx
    .select({ name: contacts.name })
    .from(contacts)
    .where(eq(contacts.id, document.contactId))
  await recordHistory(workspace, {
    action: `${document.kind}.${action}`,
    entityType: document.kind,
    entityId: document.id,
    label: [document.number ?? labelOf(document.kind), contact?.name].join(", "),
    branchId: document.branchId,
    changes,
  })
}

export const LABELS = {
  date: "Date",
  dueDate: "Due",
  place: "Place of supply",
  reference: "Vendor's number",
  taxable: "Before tax",
  total: "Total",
  tds: "TDS",
}
export const describe = (document: Document) => ({
  date: formatDate(document.date),
  dueDate: formatDate(document.dueDate),
  place: stateName(document.placeOfSupply),
  reference: document.reference,
  taxable: formatMoney(document.taxable),
  total: formatMoney(document.total),
  tds: document.tds > 0 ? formatMoney(document.tds) : "",
})

export async function price(
  workspace: Workspace,
  kind: DocumentKind,
  values: Omit<DocumentValues, "lines"> & { lines: PricingLine[] }
) {
  const branch = await findBranch(workspace, values.branchId, true)
  const contact = await findOpenContact(
    workspace,
    values.contactId,
    DOCUMENT_KINDS[kind].side,
    branch.id
  )
  return priceDocument(workspace, { kind, branch, contact, ...values })
}

/** A bill entered twice would be paid twice. */
export async function savingReference<Result>(
  work: () => Promise<Result>
): Promise<Result> {
  try {
    return await work()
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError(
      "CONFLICT",
      "A bill with this number from this vendor is already there.",
      "reference"
    )
  }
}

export async function titleOf({ tx }: Workspace, document: Document) {
  const [contact] = await tx
    .select({ name: contacts.name })
    .from(contacts)
    .where(eq(contacts.id, document.contactId))
  // The vendor's number tells two bills of the same vendor apart.
  const name = [labelOf(document.kind), document.reference].filter(Boolean).join(" ")
  return `${name} for ${contact.name}`
}

export const GONE: DocumentStatus[] = ["cancelled", "discarded"]

export async function findDerived({ tx }: Workspace, id: string) {
  const [derived] = await tx
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.sourceId, id), notInArray(documents.status, GONE)))
    .limit(1)
  return derived
}
