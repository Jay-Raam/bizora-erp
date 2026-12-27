import "server-only"
import { eq, sql } from "drizzle-orm"
import { getConfig } from "../../config"
import { authDatabase } from "../../db/client"
import { emailOutbox, users } from "../../db/schema"
import { logger } from "../../logger"
import { decrypt } from "../../security/crypto"
import { OUTBOX_CONTEXT, type EmailMessage } from "./outbox"
import { writeEmail } from "./templates"
import type { SendEmail } from "./transport"

const MAX_ATTEMPTS = 6
const BATCH = 20

type Claimed = { id: string; payload: Buffer; attempts: number; expired: boolean }

/** Sends the emails that are due. Safe to run in several processes at once. */
export async function sendWaitingEmails(send: SendEmail): Promise<number> {
  const claimed = await claim()
  await Promise.all(claimed.map((row) => deliver(row, send)))
  return claimed.length
}

/** Takes a batch by moving its next try forward. If this process dies, the batch comes back later. */
async function claim(): Promise<Claimed[]> {
  const { rows } = await authDatabase().execute<Claimed>(sql`
    update email_outbox set
      attempts = attempts + 1,
      next_attempt_at = now() + interval '30 seconds' * power(3, attempts)
    where id in (
      select id from email_outbox
      where status = 'waiting' and next_attempt_at <= now()
      order by next_attempt_at limit ${BATCH} for update skip locked
    )
    returning id, payload, attempts, coalesce(expires_at <= now(), false) as expired`)
  return rows
}

async function deliver(row: Claimed, send: SendEmail) {
  if (row.expired) return finish(row.id, "skipped")
  try {
    const message = JSON.parse(decrypt(row.payload, OUTBOX_CONTEXT)) as EmailMessage
    const accountExists = await hasAccount(message.to)
    // Decided here and not during the request, so the reply never shows whether an account exists.
    const isForNobody =
      message.kind === "code" && message.purpose !== "register" && !accountExists
    if (isForNobody) return finish(row.id, "skipped")

    await send(message.to, writeEmail(message, accountExists, getConfig().APP_URL))
    await finish(row.id, "sent")
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 300) : "Unknown"
    logger.error({ emailId: row.id, attempt: row.attempts, reason }, "Email was not sent")
    if (row.attempts >= MAX_ATTEMPTS) await finish(row.id, "failed", reason)
  }
}

/** Finished emails hold no contents. Their rows are kept for a month to answer "was it sent?". */
export async function removeOldEmails() {
  await authDatabase().execute(
    sql`delete from email_outbox where status <> 'waiting' and created_at < now() - interval '30 days'`
  )
}

async function hasAccount(email: string) {
  const found = await authDatabase()
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
  return found.length > 0
}

async function finish(
  id: string,
  status: "sent" | "skipped" | "failed",
  lastError?: string
) {
  await authDatabase()
    .update(emailOutbox)
    .set({ status, lastError, payload: null, finishedAt: sql`now()` })
    .where(eq(emailOutbox.id, id))
}
