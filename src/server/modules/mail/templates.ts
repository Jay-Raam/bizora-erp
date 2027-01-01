import { APP_NAME } from "@/shared/app"
import type { EmailMessage } from "./outbox"

export type Email = {
  subject: string
  text: string
  html: string
  replyTo?: { name: string; address: string }
  /** Pictures inside the text have a `cid`. The others are files to open. */
  attachments?: {
    cid?: string
    filename: string
    content: Buffer
    contentType: string
    contentDisposition: "inline" | "attachment"
  }[]
}

const CODE_TITLES = {
  prove: "Your code to confirm that it is you",
  "sign-in": "Your sign-in code",
  register: "Confirm your email",
  "reset-password": "Your password reset code",
}

/** Emails about a company wear its name and logo. Those about the account itself are from the app. */
export function writeEmail(
  message: EmailMessage,
  accountExists: boolean,
  appUrl: string
): Email {
  const { title, paragraphs, code } = wordsOf(message, accountExists, appUrl)
  const email = layout(
    title,
    paragraphs,
    code,
    "organisation" in message ? { name: message.organisation, logo: message.logo } : null
  )
  if (
    message.kind !== "paper" &&
    message.kind !== "statement" &&
    message.kind !== "payment-reminder"
  )
    return email
  // An answer reaches the person who asked.
  const replyTo = { name: message.organisation, address: message.replyTo }
  if (message.kind === "payment-reminder") return { ...email, replyTo }
  return {
    ...email,
    replyTo,
    attachments: [
      ...(email.attachments ?? []),
      {
        filename: message.file.name,
        content: Buffer.from(message.file.content, "base64"),
        contentType: "application/pdf",
        contentDisposition: "attachment",
      },
    ],
  }
}

type Words = { title: string; paragraphs: string[]; code?: string }
const words = (title: string, paragraphs: string[], code?: string): Words => ({
  title,
  paragraphs,
  code,
})

/** `accountExists` matters when someone registers with an address that already has an account. */
function wordsOf(message: EmailMessage, accountExists: boolean, appUrl: string): Words {
  switch (message.kind) {
    case "code":
      if (message.purpose === "register" && accountExists) {
        return words("You already have an account", [
          `Someone tried to register with this address on ${APP_NAME}, and it already has an account.`,
          `If it was you, sign in at ${appUrl}/login or choose "Forgot password?".`,
          "If it was not you, you can ignore this email.",
        ])
      }
      if (message.purpose === "prove")
        return words(
          CODE_TITLES.prove,
          [
            `Type it in ${APP_NAME} to go on with what you were doing, such as changing your password. It works for 10 minutes, only in the browser that asked for it.`,
            `Never share this code. If you did not ask for it, somebody is signed in as you: set a new password now at ${appUrl}/forgot-password.`,
          ],
          message.code
        )
      return words(
        CODE_TITLES[message.purpose],
        [
          "It works for 10 minutes, only in the browser that asked for it.",
          `Never share this code. ${APP_NAME} will never ask you for it. If you did not ask for it, ignore this email.`,
        ],
        message.code
      )
    case "password-changed":
      return words("Your password was changed", [
        "You have been signed out on every other device.",
        `If this was not you, set a new password now at ${appUrl}/forgot-password and tell your admin.`,
      ])
    case "mfa-on":
      return words("Authenticator app turned on", [
        "Signing in now also needs a code from your authenticator app.",
        "Keep your recovery codes somewhere safe.",
      ])
    case "mfa-off":
      return words("Authenticator app turned off", [
        "Signing in no longer needs a code from your authenticator app.",
        `If this was not you, set a new password now at ${appUrl}/forgot-password and tell your admin.`,
      ])
    case "passkey-added":
      return words("A passkey was added", [
        "Someone can now sign in to your account with it.",
        `If this was not you, set a new password now at ${appUrl}/forgot-password. That removes every passkey.`,
      ])
    case "approval-needed": {
      const start = {
        asked: `${message.requestedBy} asks for your approval.`,
        reminded: "A request is still waiting for you, and its time is almost over.",
        escalated: `A request from ${message.requestedBy} was not decided, so it now comes to you.`,
      }[message.reason]
      return words(`${message.what} to approve: ${message.title}`, [
        start,
        describeApproval(message),
        `See the details and decide: ${appUrl}${message.path}`,
      ])
    }
    case "approval-result": {
      const end = {
        approved: `${message.by} approved your request.`,
        rejected: `${message.by} rejected your request. You can change it and send it again.`,
        expired:
          "Nobody decided your request in time, so it was sent back to you. You can send it again.",
        locked:
          "Nobody decided your request in time, so this level is closed. Unlock it to start again from the first level.",
      }[message.result]
      return words(`${message.what} ${message.result}: ${message.title}`, [
        end,
        describeApproval(message),
        ...(message.comment ? [`Comment: ${message.comment}`] : []),
        `See it here: ${appUrl}${message.path}`,
      ])
    }
    case "payslip":
      return words(`Your payslip for ${message.month}`, [
        `Your payslip from ${message.organisation} is ready.`,
        `Sign in to read it: ${appUrl}${message.path}`,
        "For your safety it is not attached, and this email holds no amounts.",
      ])
    case "request-received":
      return words("A new organisation request", [
        `${message.from} asks to use ${APP_NAME} for ${message.company}.`,
        `See it and decide: ${appUrl}/admin/requests`,
      ])
    case "request-approved":
      return words("Your organisation is approved", [
        `${message.company} can now use ${APP_NAME}.`,
        `Sign in at ${appUrl}/login with this email address and the password you chose.`,
        "At the first sign-in you set up an authenticator app, then your organisation's details.",
      ])
    case "request-rejected":
      return words("Your organisation request was not approved", [
        `We could not approve ${message.company}.`,
        `The reason: ${message.reason}`,
        `Sign in at ${appUrl}/login to correct it and send it again.`,
      ])
    case "paper":
      return words(`${message.what} ${message.number}`, [
        ...message.message.split(/\n+/).filter(Boolean),
        `${message.what} ${message.number} for ${message.amount} from ${message.organisation} is attached.`,
      ])
    case "statement":
      return words(`Statement, ${message.days}`, [
        ...message.message.split(/\n+/).filter(Boolean),
        `The statement from ${message.organisation} is attached. The balance at the end is ${message.closing}.`,
        ...message.howToPay,
      ])
    case "payment-reminder":
      return words(`Payment of invoice ${message.number}`, [
        `Dear ${message.customer},`,
        message.late
          ? `Invoice ${message.number} was due on ${message.dueDate}. ${message.open} is still open.`
          : `Invoice ${message.number} is due on ${message.dueDate}. ${message.open} is open.`,
        ...message.message.split(/\n+/).filter(Boolean),
        ...message.howToPay,
        `If you have paid already, please ignore this. ${message.organisation}`,
      ])
    case "invite":
      return words(`You are invited to ${message.organisation}`, [
        `${message.invitedBy} invited you to join ${message.organisation} on ${APP_NAME} as ${message.role}.`,
        `Sign in at ${appUrl}/login with this email address, or register at ${appUrl}/register?invited=1 if you are new. The invite will be waiting for you.`,
        "The invite is open for 7 days.",
      ])
  }
}

function describeApproval(facts: {
  title: string
  amount: string | null
  organisation: string
}): string {
  return [facts.title, ...(facts.amount ? [facts.amount] : []), facts.organisation].join(
    ", "
  )
}

type Company = Pick<Extract<EmailMessage, { organisation: string }>, "logo"> & {
  name: string
}

const LOGO = "logo"

function layout(
  title: string,
  paragraphs: string[],
  code: string | undefined,
  company: Company | null
): Email {
  // Names come from people, so line breaks must not reach the subject line.
  const from = company?.name ?? APP_NAME
  const subject = `${title} | ${from}`.replace(/[\r\n]+/g, " ")
  const text = [title, ...(code ? [code] : []), ...paragraphs].join("\n\n")
  const body = paragraphs
    .map(
      (paragraph) =>
        `<p style="margin:0 0 14px;color:#3f4b48">${escapeHtml(paragraph)}</p>`
    )
    .join("")
  const codeBlock = code
    ? `<p style="margin:0 0 20px;font-size:32px;font-weight:600;letter-spacing:6px">${escapeHtml(code)}</p>`
    : ""
  const picture = company?.logo
    ? `<img src="cid:${LOGO}" width="${company.logo.width}" height="${company.logo.height}" alt="" style="display:block;margin:0 0 12px">`
    : ""
  const end = company
    ? `<p style="margin:24px 0 0;font-size:12px;color:#5a6663">Sent with ${escapeHtml(APP_NAME)} for ${escapeHtml(company.name)}.</p>`
    : ""
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:32px 16px;background:#eef3f1;font-family:Segoe UI,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#14201d"><div style="max-width:480px;margin:0 auto;padding:32px;background:#ffffff;border-radius:12px">${picture}<p style="margin:0 0 24px;font-weight:600;color:#00704e">${escapeHtml(from)}</p><h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">${escapeHtml(title)}</h1>${codeBlock}${body}${end}</div></body></html>`
  return {
    subject,
    text,
    html,
    ...(company?.logo && {
      attachments: [
        {
          cid: LOGO,
          filename: "logo.png",
          content: Buffer.from(company.logo.content, "base64"),
          contentType: "image/png",
          contentDisposition: "inline" as const,
        },
      ],
    }),
  }
}

const ENTITIES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ENTITIES[character])
}
