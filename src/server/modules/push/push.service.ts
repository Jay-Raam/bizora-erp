import "server-only"
import { eq, sql } from "drizzle-orm"
import { sendNotification, WebPushError } from "web-push"
import { REMIND_MINUTES, RING_SECONDS } from "@/shared/chat/chat.schema"
import type { PushDevice } from "@/shared/push/push.schema"
import { getConfig } from "../../config"
import { appDatabase } from "../../db/client"
import { users } from "../../db/schema"
import { logger } from "../../logger"
import { pushKeys } from "../../security/push-keys"
import type { Session } from "../../security/sessions"
import { refuseDemo } from "../access/demo"
import { asUser, type Workspace } from "../access/workspace"

/**
 * Notifications for when the app is closed. They travel through the makers of the browser, who
 * cannot read them, and still say only who wrote. The rules for who gets one are functions in
 * drizzle/0073_push_security.sql.
 */

/** Whether this browser is set up for this person. Somebody else may have used it before. */
export const isKnown = ({ userId }: Session, endpoint: string) =>
  asUser(userId, async (tx) => {
    const { rows } = await tx.execute<{ known: boolean }>(
      sql`select knows_push_device(${endpoint}) as known`
    )
    return rows[0].known
  })

export const saveDevice = ({ id, userId }: Session, device: PushDevice) =>
  asUser(userId, async (tx) => {
    const [user] = await tx
      .select({ demo: users.demo })
      .from(users)
      .where(eq(users.id, userId))
    refuseDemo(user, "get notifications")
    await tx.execute(sql`select save_push_device(
      ${id}, ${device.endpoint}, ${device.publicKey}, ${device.secret})`)
  })

export const removeDevice = ({ userId }: Session, endpoint: string) =>
  asUser(userId, async (tx) => {
    await tx.execute(sql`select drop_push_device(${endpoint})`)
  })

/** Call in the same transaction as the message, so there is never one without the other. */
export const queueChatNotices = ({ tx }: Workspace, messageId: string) =>
  tx.execute(sql`select queue_chat_notices(${messageId})`)

type Taken = {
  title: string
  body: string
  path: string
  tag: string
  badge: number
  endpoint: string
  public_key: string
  secret: string
}

/** Late ones are of no use. The browser gives up after this many seconds. */
const KEPT_SECONDS = 12 * 60 * 60

/** Sends what waits, and says how many there were. A notification that fails is not repeated. */
export async function sendWaitingNotices(): Promise<number> {
  const { rows } = await appDatabase().execute<Taken>(
    sql`select * from take_push_notices()`
  )
  if (rows.length === 0) return 0
  const vapidDetails = { subject: new URL(getConfig().APP_URL).origin, ...pushKeys() }
  await Promise.all(
    rows.map(async ({ endpoint, public_key, secret, ...notice }) => {
      try {
        await sendNotification(
          { endpoint, keys: { p256dh: public_key, auth: secret } },
          JSON.stringify(notice),
          {
            vapidDetails,
            // A call that is over must not ring later.
            TTL: notice.tag.startsWith("call")
              ? RING_SECONDS
              : notice.tag.startsWith("meeting")
                ? REMIND_MINUTES * 60
                : KEPT_SECONDS,
            urgency: "high",
            // The newest of one chat replaces the older ones while a phone is switched off.
            topic: notice.tag.replaceAll("-", "").slice(0, 32),
            timeout: 10_000,
          }
        )
      } catch (error) {
        const status = error instanceof WebPushError ? error.statusCode : undefined
        // The browser was reset, or the person took the permission away.
        if (status === 404 || status === 410)
          await appDatabase().execute(sql`select drop_push_device(${endpoint})`)
        else logger.warn({ status }, "A notification was not sent")
      }
    })
  )
  return rows.length
}
