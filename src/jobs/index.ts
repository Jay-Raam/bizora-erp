import { setTimeout } from "node:timers/promises"
import { closeDatabases } from "@/server/db/client"
import { logger } from "@/server/logger"
import { removeOldEmails, sendWaitingEmails } from "@/server/modules/mail/send-waiting"
import { doDailyWork } from "@/server/modules/employees/daily-work"
import { attendToApprovals } from "@/server/modules/approvals/time-limits"
import { createTransport } from "@/server/modules/mail/transport"
import { eraseOldStatuses } from "@/server/modules/chat/community.service"
import { attendToMeetings } from "@/server/modules/chat/meetings.service"
import { eraseLeftoverFiles } from "@/server/modules/chat/files.service"
import { sendWaitingNotices } from "@/server/modules/push/push.service"
import { sendDueReminders } from "@/server/modules/reminders/reminders.service"
import { makeDueInvoices } from "@/server/modules/recurring/run"

/** Background work. Runs beside Next.js as its own process, with no open port. */

const PAUSE_BETWEEN_EMAILS = 1_000
const PAUSE_BETWEEN_NOTICES = 1_500
const PAUSE_BETWEEN_MEETINGS = 20_000
const PAUSE_BETWEEN_DEADLINES = 30_000
/** More often than daily, so that a restart or a new day is never missed for long. */
const PAUSE_BETWEEN_DAILY_WORK = 30 * 60_000
const PAUSE_AFTER_ERROR = 5_000
const CLEAN_EVERY = 60 * 60_000

const stop = new AbortController()
/** Ends early when the process is asked to stop, however long the rest would be. */
const pause = (milliseconds: number) =>
  setTimeout(milliseconds, undefined, { signal: stop.signal }).catch(() => undefined)

/** Works again at once while there is more to do, and rests in between. */
async function repeat(name: string, rest: number, work: () => Promise<number>) {
  while (!stop.signal.aborted) {
    try {
      const handled = await work()
      if (handled === 0) await pause(rest)
    } catch (error) {
      logger.error({ err: error, job: name }, "Background job failed")
      await pause(PAUSE_AFTER_ERROR)
    }
  }
}

async function main() {
  const send = createTransport()
  const cleaning = setInterval(() => {
    removeOldEmails().catch((error) => logger.error({ err: error }, "Cleaning failed"))
  }, CLEAN_EVERY)
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => stop.abort())

  logger.info("Background jobs started")
  await Promise.all([
    repeat("email", PAUSE_BETWEEN_EMAILS, () => sendWaitingEmails(send)),
    repeat("notifications", PAUSE_BETWEEN_NOTICES, sendWaitingNotices),
    repeat("meetings", PAUSE_BETWEEN_MEETINGS, async () => {
      await attendToMeetings()
      return 0
    }),
    repeat("people", PAUSE_BETWEEN_DAILY_WORK, async () => {
      await doDailyWork()
      await makeDueInvoices()
      await sendDueReminders()
      return 0
    }),
    repeat("approvals", PAUSE_BETWEEN_DEADLINES, async () => {
      await attendToApprovals()
      await eraseOldStatuses()
      await eraseLeftoverFiles()
      return 0
    }),
  ])
  clearInterval(cleaning)
  await closeDatabases()
}

main().catch((error) => {
  logger.fatal({ err: error }, "Background jobs could not start")
  process.exit(1)
})
