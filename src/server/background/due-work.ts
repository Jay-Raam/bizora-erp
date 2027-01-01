import "server-only"
import { logger } from "../logger"
import { attendToApprovals } from "../modules/approvals/time-limits"
import { eraseOldStatuses } from "../modules/chat/community.service"
import { attendToMeetings } from "../modules/chat/meetings.service"
import { eraseLeftoverFiles } from "../modules/chat/files.service"
import { doDailyWork } from "../modules/employees/daily-work"
import { removeOldEmails, sendWaitingEmails } from "../modules/mail/send-waiting"
import { sendWaitingNotices } from "../modules/push/push.service"
import { makeDueCopies } from "../modules/recurring/run"
import { sendDueReminders } from "../modules/reminders/reminders.service"
import { createTransport } from "../modules/mail/transport"

/**
 * The work of `src/jobs` for Vercel, where no process runs beside the app. Emails go out after the
 * answer to the request that made them. Time limits of approvals are looked at while people use the
 * app, and everything once a day.
 */

const BETWEEN_LOOKS = 10 * 60_000
const MOST_BATCHES = 5
let lastLook = 0

export async function doWaitingWork(): Promise<void> {
  if (Date.now() - lastLook > BETWEEN_LOOKS) {
    lastLook = Date.now()
    // Before the emails, because a reminder is one.
    await trying("approvals", attendToApprovals)
    // First the messages, then the files that belonged to them.
    await trying("old statuses", eraseOldStatuses)
    await trying("chat files", eraseLeftoverFiles)
  }
  await trying("meetings", attendToMeetings)
  await trying("notifications", sendWaitingNotices)
  await trying("email", sendEmails)
}

export async function doEverythingDue(): Promise<void> {
  await trying("people", doDailyWork)
  await trying("repeating invoices and bills", makeDueCopies)
  await trying("payment reminders", sendDueReminders)
  await trying("old statuses", eraseOldStatuses)
  await trying("chat files", eraseLeftoverFiles)
  await trying("approvals", attendToApprovals)
  await trying("email", sendEmails)
  await trying("cleaning", removeOldEmails)
}

async function sendEmails() {
  const send = createTransport()
  for (let batch = 0; batch < MOST_BATCHES; batch++)
    if ((await sendWaitingEmails(send)) === 0) return
}

/** One kind of work with a problem must not hold up the others. */
async function trying(job: string, work: () => Promise<unknown>) {
  try {
    await work()
  } catch (error) {
    logger.error({ err: error, job }, "Background job failed")
  }
}
