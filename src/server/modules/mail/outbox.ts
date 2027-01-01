import "server-only"
import type { Database, Transaction } from "../../db/client"
import { emailOutbox } from "../../db/schema"
import { encrypt } from "../../security/crypto"
import type { CodePurpose } from "../../security/email-codes"

/** An email about a company. The logo is a PNG as text, with the size it is shown in. */
type FromCompany = {
  organisation: string
  logo?: { content: string; width: number; height: number }
}

type ApprovalFacts = FromCompany & {
  /** The kind of record, such as "Journal". */
  what: string
  title: string
  amount: string | null
  path: string
}

export type EmailMessage =
  | { kind: "code"; to: string; purpose: CodePurpose; code: string }
  | { kind: "password-changed"; to: string }
  | { kind: "mfa-on"; to: string }
  | { kind: "mfa-off"; to: string }
  | { kind: "passkey-added"; to: string }
  | ({
      kind: "approval-needed"
      to: string
      reason: "asked" | "reminded" | "escalated"
      requestedBy: string
    } & ApprovalFacts)
  | ({
      kind: "approval-result"
      to: string
      result: "approved" | "rejected" | "expired" | "locked"
      by: string
      comment: string
    } & ApprovalFacts)
  | ({ kind: "payslip"; to: string; month: string; path: string } & FromCompany)
  | ({ kind: "invite"; to: string; role: string; invitedBy: string } & FromCompany)
  | ({
      kind: "paper"
      to: string
      /** Such as "Invoice". */
      what: string
      number: string
      amount: string
      message: string
      /** The person who sent it, so that an answer reaches them. */
      replyTo: string
      /** The PDF, as text. */
      file: { name: string; content: string }
    } & FromCompany)
  | ({
      kind: "statement"
      to: string
      /** Such as "1 Apr 2026 to 31 Mar 2027". */
      days: string
      closing: string
      message: string
      howToPay: string[]
      replyTo: string
      file: { name: string; content: string }
    } & FromCompany)
  | ({
      kind: "payment-reminder"
      to: string
      customer: string
      number: string
      open: string
      dueDate: string
      late: boolean
      message: string
      howToPay: string[]
      replyTo: string
    } & FromCompany)
  | { kind: "request-received"; to: string; company: string; from: string }
  | { kind: "request-approved"; to: string; company: string }
  | { kind: "request-rejected"; to: string; company: string; reason: string }

export const OUTBOX_CONTEXT = "email_outbox"

/** Saves an email to be sent by the background job. Contents are encrypted while they wait. */
export async function queueEmail(
  database: Database | Transaction,
  message: EmailMessage,
  expiresAt?: Date
): Promise<void> {
  await database.insert(emailOutbox).values({
    kind: message.kind,
    payload: encrypt(JSON.stringify(message), OUTBOX_CONTEXT),
    ...(expiresAt && { expiresAt }),
  })
}
