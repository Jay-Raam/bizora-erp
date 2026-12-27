import "server-only"
import { and, eq } from "drizzle-orm"
import type { IrnValues, TransportValues } from "@/shared/trade/einvoice"
import { rightFor } from "@/shared/permissions"
import { einvoices } from "../../db/schema"
import { AppError, notAllowed } from "../../errors"
import type { Workspace } from "../access/workspace"
import { getDocument } from "../documents/document-list.service"
import { recordHistory } from "../history/record"
import { recordExport } from "../reports/reports.service"
import { einvoiceFile, problemsOf, type EinvoiceDocument } from "./einvoice.file"

/** Only somebody who may write such a paper may report it to the government. */
async function findIssued(workspace: Workspace, id: string) {
  const document = await getDocument(workspace, id)
  if (document.kind !== "invoice" && document.kind !== "creditNote")
    throw new AppError("CONFLICT", "Only invoices and credit notes are e-invoiced.")
  const right = rightFor(document.kind, "add")!
  if (!workspace.access.can(right, document.branchId)) throw notAllowed()
  const { seller, buyer, number } = document
  if (!seller || !buyer || !number || !["open", "closed"].includes(document.status))
    throw new AppError("CONFLICT", "Issue it first.")
  return { ...document, kind: document.kind, seller, buyer, number }
}

export async function getEinvoiceFile(
  workspace: Workspace,
  id: string,
  transport: TransportValues | null
): Promise<string> {
  const document = await findIssued(workspace, id)
  const problems = problemsOf(document as EinvoiceDocument)
  if (problems.length > 0) throw new AppError("INVALID", problems.join(" "))
  await recordExport(workspace, `E-invoice, ${document.number}`, "JSON")
  return einvoiceFile(document as EinvoiceDocument, transport)
}

export async function findEinvoice({ tx, access }: Workspace, documentId: string) {
  const [found] = await tx
    .select()
    .from(einvoices)
    .where(
      and(
        eq(einvoices.orgId, access.organisation.id),
        eq(einvoices.documentId, documentId)
      )
    )
  return found ?? null
}

/** Keeps what the portal gave, which is then printed on the invoice. */
export async function recordEinvoice(
  workspace: Workspace,
  id: string,
  values: IrnValues
) {
  const { tx, access } = workspace
  const document = await findIssued(workspace, id)
  const row = { ...values, irn: values.irn.toLowerCase() }
  await tx
    .insert(einvoices)
    .values({
      ...row,
      orgId: access.organisation.id,
      documentId: id,
      branchId: document.branchId,
    })
    .onConflictDoUpdate({
      target: [einvoices.orgId, einvoices.documentId],
      set: row,
    })
  await recordHistory(workspace, {
    action: `${document.kind}.einvoiced`,
    entityType: document.kind,
    entityId: id,
    label: document.number,
    branchId: document.branchId,
    changes: [{ field: "IRN", before: null, after: row.irn }],
  })
}
