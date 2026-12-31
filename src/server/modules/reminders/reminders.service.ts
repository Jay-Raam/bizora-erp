import "server-only"
import { eq, sql } from "drizzle-orm"
import { formatDate, todayInIndia } from "@/shared/dates"
import type { PaymentDetails } from "@/shared/documents/document-settings.schema"
import type { PaperEmailValues } from "@/shared/documents/paper-sharing"
import {
  describeReminderDay,
  FIRST_REMINDER_SETTINGS,
  type ReminderSettings,
} from "@/shared/documents/reminders"
import { formatMoney } from "@/shared/money"
import { appDatabase } from "../../db/client"
import { paymentReminders, reminderSettings } from "../../db/schema"
import { AppError, notAllowed } from "../../errors"
import { logger } from "../../logger"
import { limitRate } from "../../security/rate-limit"
import { refuseDemo } from "../access/demo"
import { asPerson, type Workspace } from "../access/workspace"
import { getSettings } from "../branding/settings.service"
import { findReadable } from "../documents/extras.service"
import { findChanges, recordHistory } from "../history/record"
import { queueCompanyEmails } from "../mail/company-email"

export async function getReminderSettings({
  tx,
  access,
}: Workspace): Promise<ReminderSettings> {
  const [found] = await tx
    .select()
    .from(reminderSettings)
    .where(eq(reminderSettings.orgId, access.organisation.id))
  if (!found) return FIRST_REMINDER_SETTINGS
  return { active: found.active, days: found.days, message: found.message }
}

const LABELS = { active: "Sent by themselves", days: "When", message: "Message" }
const describe = ({ active, days, message }: ReminderSettings) => ({
  active: active ? "Yes" : "No",
  days: days.map(describeReminderDay).join(", "),
  message,
})

/** They go out in the name of whoever saved this last. */
export async function saveReminderSettings(
  workspace: Workspace,
  values: ReminderSettings
) {
  const { tx, access } = workspace
  refuseDemo(access.user, "change this")
  const before = await getReminderSettings(workspace)
  const row = {
    ...values,
    days: [...values.days].sort((a, b) => a - b),
    savedBy: access.user.id,
  }
  await tx
    .insert(reminderSettings)
    .values({ ...row, orgId: access.organisation.id })
    .onConflictDoUpdate({ target: reminderSettings.orgId, set: row })
  const changes = findChanges(LABELS, describe(before), describe(row))
  if (changes.length === 0) return
  await recordHistory(workspace, {
    action: "organisation.reminders",
    entityType: "organisation",
    entityId: access.organisation.id,
    label: access.organisation.name,
    changes,
  })
}

/** Asks a customer for the money of one invoice. */
export async function sendReminder(
  workspace: Workspace,
  documentId: string,
  { to, message }: PaperEmailValues,
  automatic = false
) {
  const { tx, access } = workspace
  refuseDemo(access.user, "send emails")
  const { document, contact } = await findReadable(workspace, documentId)
  if (!access.can("invoice.add", document.branchId)) throw notAllowed()
  const open = document.total - document.settled
  if (document.kind !== "invoice" || document.status !== "open" || open <= 0)
    throw new AppError("CONFLICT", "Only for an issued invoice that is not paid yet.")
  await limitRate("paperEmailOrg", access.organisation.id)
  await tx.insert(paymentReminders).values({
    orgId: access.organisation.id,
    documentId,
    branchId: document.branchId,
    sentTo: to,
    automatic,
    sentBy: access.user.id,
  })
  const { payment } = await getSettings(workspace)
  await queueCompanyEmails(workspace, [
    {
      kind: "payment-reminder",
      to,
      organisation: access.organisation.name,
      customer: contact,
      number: document.number!,
      open: formatMoney(open),
      dueDate: formatDate(document.dueDate),
      late: document.dueDate < todayInIndia(),
      message,
      howToPay: howToPay(payment),
      replyTo: access.user.email,
    },
  ])
  await recordHistory(workspace, {
    action: "invoice.reminded",
    entityType: "invoice",
    entityId: documentId,
    label: `${document.number}, to ${to}`,
    branchId: document.branchId,
  })
}

const howToPay = (payment: PaymentDetails): string[] => [
  ...(payment.upi ? [`UPI: ${payment.upi}`] : []),
  ...(payment.accountNumber
    ? [
        `Account ${payment.accountNumber}, IFSC ${payment.ifsc}, ${payment.accountName}, ${payment.bankName}`,
      ]
    : []),
]

type Due = {
  document_id: string
  branch_id: string
  saved_by: string
  slug: string
  email: string
  message: string
}

/** The daily job. A day that was missed is caught up within two days, and nobody is asked twice. */
export async function sendDueReminders(today = todayInIndia()): Promise<void> {
  const { rows } = await appDatabase().execute<Due>(
    sql`select * from reminders_due(${today})`
  )
  for (const due of rows)
    // One that fails must not hold up the others.
    try {
      await asPerson(due.saved_by, due.slug, due.branch_id, (workspace) =>
        sendReminder(
          workspace,
          due.document_id,
          { to: due.email, message: due.message },
          true
        )
      )
    } catch (error) {
      logger.error({ err: error, documentId: due.document_id }, "A reminder failed")
    }
}
