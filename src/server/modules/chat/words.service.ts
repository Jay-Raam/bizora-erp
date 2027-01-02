import "server-only"
import { eq, sql } from "drizzle-orm"
import type { ReportReason } from "@/shared/chat/reports"
import { formatMoment } from "@/shared/moments"
import { makeFilter, type WordRules } from "@/shared/chat/words"
import { chatStops, chatWordRules } from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import { limitRate } from "../../security/rate-limit"
import { refuseDemo } from "../access/demo"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"

/**
 * Keeps the chat civil: the list of unwanted words, messages that people show to the owner, and who
 * may not write for a while. The rules are functions in drizzle/0084_chat_words_security.sql.
 */

function needOwner({ access }: Workspace) {
  if (!access.isOwner) throw notAllowed()
}

export async function loadWordRules({ tx, access }: Workspace): Promise<WordRules> {
  const [rules] = await tx
    .select({
      isOn: chatWordRules.isOn,
      usesStarter: chatWordRules.usesStarter,
      words: chatWordRules.words,
    })
    .from(chatWordRules)
    .where(eq(chatWordRules.orgId, access.organisation.id))
  return rules ?? { isOn: true, usesStarter: true, words: [] }
}

export async function saveWordRules(workspace: Workspace, rules: WordRules) {
  needOwner(workspace)
  const { tx, access } = workspace
  await tx
    .insert(chatWordRules)
    .values({ orgId: access.organisation.id, ...rules })
    .onConflictDoUpdate({ target: chatWordRules.orgId, set: rules })
  await recordHistory(workspace, {
    action: "chat.words",
    entityType: "chat",
    label: access.organisation.name,
  })
}

/** For what the server can read, such as the name of a group. Messages are checked on the devices. */
export async function needClean(workspace: Workspace, text: string, field: string) {
  const found = makeFilter(await loadWordRules(workspace)).find(text)
  if (found) throw new AppError("INVALID", `"${found}" is not allowed here.`, field)
}

// ---------- Reports ----------

const rowsOf = async <Row extends Record<string, unknown>>(
  { tx }: Workspace,
  query: ReturnType<typeof sql>
) => (await tx.execute<Row>(query)).rows

export async function reportMessage(
  workspace: Workspace,
  messageId: string,
  reason: ReportReason
) {
  const { user } = workspace.access
  refuseDemo(user, "report messages")
  await limitRate("chatReport", user.id)
  const [{ done }] = await rowsOf<{ done: boolean }>(
    workspace,
    sql`select report_message(${messageId}, ${reason}) as done`
  )
  if (!done) throw notFound("The message")
}

/** How many wait for the owner. Nobody else learns that there are any. */
export async function countReports(workspace: Workspace) {
  if (!workspace.access.isOwner) return 0
  const [{ waiting }] = await rowsOf<{ waiting: number }>(
    workspace,
    sql`select open_reports() as waiting`
  )
  return waiting
}

export async function listReports(workspace: Workspace) {
  needOwner(workspace)
  const rows = await rowsOf<{
    message_id: string
    chat_id: string
    chat_name: string
    author_id: string
    author_name: string
    reasons: string[]
    reporters: string[]
    before: number
    sent_at: string
    version: number
    sender_keys_id: string
    signing_key: string
    client_id: string
    sealed: string
    admin_key_id: string
    admin_sealed: string
    maker_signing_key: string
  }>(workspace, sql`select * from reported_messages()`)
  return rows.map((row) => ({
    messageId: row.message_id,
    chatId: row.chat_id,
    chatName: row.chat_name,
    authorId: row.author_id,
    authorName: row.author_name,
    reasons: row.reasons as ReportReason[],
    reporters: row.reporters,
    before: row.before,
    sentAt: new Date(row.sent_at),
    version: row.version,
    senderKeysId: row.sender_keys_id,
    signingKey: row.signing_key,
    clientId: row.client_id,
    sealed: row.sealed,
    adminKeyId: row.admin_key_id,
    adminSealed: row.admin_sealed,
    makerSigningKey: row.maker_signing_key,
  }))
}

/** The text is erased with it. */
export async function finishReport(workspace: Workspace, messageId: string) {
  needOwner(workspace)
  const reports = await listReports(workspace)
  if (!reports.some((report) => report.messageId === messageId))
    throw notFound("The report")
  await workspace.tx.execute(sql`select finish_report(${messageId})`)
}

// ---------- Who may not write for a while ----------

export async function findMyStop({ tx, access }: Workspace) {
  const [stop] = await tx
    .select({ until: chatStops.until })
    .from(chatStops)
    .where(
      sql`${chatStops.orgId} = ${access.organisation.id} and ${chatStops.userId} = ${access.user.id}
        and ${chatStops.until} > now()`
    )
  return stop?.until ?? null
}

export async function needNotStopped(workspace: Workspace) {
  const until = await findMyStop(workspace)
  if (until)
    throw new AppError(
      "NOT_ALLOWED",
      `You cannot write in the chat until ${formatMoment(until.toISOString())}.`
    )
}

export async function listStops(workspace: Workspace) {
  needOwner(workspace)
  const rows = await rowsOf<{ user_id: string; name: string; until: string }>(
    workspace,
    sql`select s.user_id, coalesce(u.name, 'Someone who left') as name, s.until
      from chat_stops s left join users u on u.id = s.user_id
      where s.org_id = ${workspace.access.organisation.id} and s.until > now() order by 2, 1`
  )
  return rows.map((row) => ({
    userId: row.user_id,
    name: row.name,
    until: new Date(row.until),
  }))
}

/** Null lets the person write again. */
export async function stopWriting(
  workspace: Workspace,
  userId: string,
  days: number | null
) {
  needOwner(workspace)
  const [{ name }] = await rowsOf<{ name: string | null }>(
    workspace,
    sql`select stop_writing(${userId}, ${days}::integer) as name`
  )
  if (name === null) throw notFound("The person")
  await recordHistory(workspace, {
    action: days === null ? "chat.allowed" : "chat.stopped",
    entityType: "chat",
    label: days === null ? name : `${name}, ${days} ${days === 1 ? "day" : "days"}`,
  })
}
