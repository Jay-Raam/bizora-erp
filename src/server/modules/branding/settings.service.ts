import "server-only"
import { eq } from "drizzle-orm"
import {
  FIRST_SETTINGS,
  type DocumentSettings,
  type PaperSettings,
  type PaymentDetails,
} from "@/shared/documents/document-settings.schema"
import type { DocumentKind } from "@/shared/trade/document-kinds"
import { documentSettings } from "../../db/schema"
import type { Workspace } from "../access/workspace"
import { findChanges, recordHistory } from "../history/record"

export async function getSettings({ tx, access }: Workspace): Promise<DocumentSettings> {
  const [found] = await tx
    .select()
    .from(documentSettings)
    .where(eq(documentSettings.orgId, access.organisation.id))
  if (!found) return FIRST_SETTINGS
  return { ...FIRST_SETTINGS, ...found.paper, payment: found.payment }
}

/** The terms that go on a document issued now. A bill has those of the vendor, so none of ours. */
export async function termsFor(
  workspace: Workspace,
  kind: DocumentKind
): Promise<string> {
  const { terms } = await getSettings(workspace)
  switch (kind) {
    case "quote":
      return terms.quote
    case "purchaseOrder":
      return terms.purchaseOrder
    case "invoice":
    case "salesOrder":
    case "deliveryChallan":
    case "creditNote":
      return terms.invoice
    case "bill":
    case "goodsReceipt":
    case "debitNote":
      return ""
  }
}

const PAPER_LABELS = {
  color: "Color",
  thanks: "Thank-you line",
  invoiceTerms: "Terms on invoices",
  quoteTerms: "Terms on quotes",
  orderTerms: "Terms on purchase orders",
  signatoryName: "Who signs",
  signatoryTitle: "Job title of who signs",
}
const flat = ({ terms, ...paper }: PaperSettings) => ({
  ...paper,
  invoiceTerms: terms.invoice,
  quoteTerms: terms.quote,
  orderTerms: terms.purchaseOrder,
})

export async function savePaper(workspace: Workspace, paper: PaperSettings) {
  const { payment, ...before } = await getSettings(workspace)
  const changes = findChanges(PAPER_LABELS, flat(before), flat(paper))
  if (changes.length === 0) return
  await save(workspace, { paper, payment })
  await record(workspace, "papers", changes)
}

const PAYMENT_LABELS = {
  accountName: "Name of the account",
  bankName: "Bank",
  accountNumber: "Account number",
  ifsc: "IFSC",
  upi: "UPI",
}

/** Customers pay to what stands here, so a change is always in the history with both values. */
export async function savePayment(workspace: Workspace, payment: PaymentDetails) {
  const { payment: before, ...paper } = await getSettings(workspace)
  const changes = findChanges(PAYMENT_LABELS, before, payment)
  if (changes.length === 0) return
  await save(workspace, { paper, payment })
  await record(workspace, "payment", changes)
}

async function save(
  { tx, access }: Workspace,
  values: { paper: PaperSettings; payment: PaymentDetails }
) {
  await tx
    .insert(documentSettings)
    .values({ orgId: access.organisation.id, ...values })
    .onConflictDoUpdate({ target: documentSettings.orgId, set: values })
}

const record = (
  workspace: Workspace,
  what: "papers" | "payment",
  changes: ReturnType<typeof findChanges>
) =>
  recordHistory(workspace, {
    action: `organisation.${what}`,
    entityType: "organisation",
    entityId: workspace.access.organisation.id,
    label: workspace.access.organisation.name,
    changes,
  })
