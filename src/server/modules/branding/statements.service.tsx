"use no memo"
import "server-only"
import { formatDate } from "@/shared/dates"
import { howToPay, type PaperEmailValues } from "@/shared/documents/paper-sharing"
import { formatMoney } from "@/shared/money"
import { notAllowed, notFound } from "../../errors"
import { renderPdf } from "../../pdf/render"
import { StatementPage, type StatementPaper } from "../../pdf/statement"
import { refuseDemo } from "../access/demo"
import type { Workspace } from "../access/workspace"
import { getContact } from "../contacts/contacts.service"
import { recordHistory } from "../history/record"
import { queueCompanyEmails } from "../mail/company-email"
import { exportReport } from "../reports/reports.service"
import { findImage } from "./images.service"
import { getSettings } from "./settings.service"

export type StatementRequest = { contactId: string; from: string; to: string }

/** Reads what goes on the statement. The report comes last, because it narrows what can be seen. */
export async function prepareStatement(
  workspace: Workspace,
  { contactId, from, to }: StatementRequest
): Promise<StatementPaper> {
  if (!workspace.access.canSomewhere("salesReport.view")) throw notAllowed()
  const contact = await getContact(workspace, contactId)
  if (!contact.isCustomer) throw notFound("The customer")
  const settings = await getSettings(workspace)
  const logo =
    (await findImage(workspace, "wideLogo")) ?? (await findImage(workspace, "logo"))
  const report = await exportReport(
    workspace,
    "customerStatement",
    { period: { from, to }, view: "one", contactId },
    "PDF"
  )
  const [table] = report.tables
  const closing = table.rows.findLast((row) => row.kind === "total")?.cells.at(-1)
  return {
    from: workspace.access.organisation.name,
    customer: contact,
    days: `${formatDate(from)} to ${formatDate(to)}`,
    closing: formatMoney(Number(closing ?? 0)),
    table,
    shortened: report.shortened,
    settings,
    logo: logo ?? null,
  }
}

export const drawStatement = async (paper: StatementPaper) => ({
  name: `Statement ${paper.customer.name}, ${paper.days}.pdf`.replace(
    /[\\/:*?"<>|]/g,
    "-"
  ),
  content: await renderPdf(
    { title: `Statement for ${paper.customer.name}`, author: paper.from },
    <StatementPage {...paper} />
  ),
})

export function checkMaySendStatement({ access }: Workspace) {
  refuseDemo(access.user, "send emails")
  if (!access.canSomewhere("invoice.add")) throw notAllowed()
}

export async function emailStatement(
  workspace: Workspace,
  contactId: string,
  paper: StatementPaper,
  pdf: Awaited<ReturnType<typeof drawStatement>>,
  { to, message }: PaperEmailValues
) {
  // Asked again, because drawing took a moment.
  checkMaySendStatement(workspace)
  const { access } = workspace
  await queueCompanyEmails(workspace, [
    {
      kind: "statement",
      to,
      organisation: access.organisation.name,
      days: paper.days,
      closing: paper.closing,
      message,
      howToPay: howToPay(paper.settings.payment),
      replyTo: access.user.email,
      file: { name: pdf.name, content: pdf.content.toString("base64") },
    },
  ])
  await recordHistory(workspace, {
    action: "contact.statementEmailed",
    entityType: "contact",
    entityId: contactId,
    label: `${paper.customer.name}, to ${to}`,
  })
}
