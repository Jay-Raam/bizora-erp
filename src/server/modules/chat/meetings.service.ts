import "server-only"
import { and, asc, eq, gt, sql } from "drizzle-orm"
import type { MeetingValues } from "@/shared/chat/chat.schema"
import { relayFiles } from "@/shared/relay"
import { appDatabase } from "../../db/client"
import { chatMeetings, chatMembers } from "../../db/schema"
import { notFound } from "../../errors"
import { logger } from "../../logger"
import { makeWakeTicket } from "../../security/relay-ticket"
import { refuseDemo } from "../access/demo"
import type { Workspace } from "../access/workspace"
import { ask, list } from "./groups.service"
import { needClean, needNotStopped } from "./words.service"

/**
 * A meeting is a chat with a day and a time. So whoever is invited can write before and after it,
 * and its call is encrypted like any other. Its title and time are not: reminders need them. The
 * rules are functions in drizzle/0080_meetings_security.sql.
 */

export async function planMeeting(
  workspace: Workspace,
  { title, startsAt, minutes, isOpen }: MeetingValues,
  people: string[]
) {
  refuseDemo(workspace.access.user, "plan meetings")
  await needNotStopped(workspace)
  await needClean(workspace, title, "title")
  const [{ id }] = await ask<{ id: string }>(
    workspace,
    sql`select plan_meeting(${title}, ${startsAt.toISOString()}::timestamptz, ${minutes}, ${isOpen}, ${list(people)}) as id`
  )
  return id
}

export async function changeMeeting(
  workspace: Workspace,
  chatId: string,
  { title, startsAt, minutes, isOpen }: MeetingValues
) {
  await needClean(workspace, title, "title")
  await ask(
    workspace,
    sql`select change_meeting(${chatId}, ${title}, ${startsAt.toISOString()}::timestamptz, ${minutes}, ${isOpen})`
  )
}

export const cancelMeeting = (workspace: Workspace, chatId: string) =>
  ask(workspace, sql`select cancel_meeting(${chatId})`)

/** Also what came before, for a month. */
export const listMeetings = ({ tx, access }: Workspace) =>
  tx
    .select({
      chatId: chatMeetings.chatId,
      startsAt: chatMeetings.startsAt,
      minutes: chatMeetings.minutes,
      isOpen: chatMeetings.isOpen,
      isCancelled: sql<boolean>`${chatMeetings.cancelledAt} is not null`,
    })
    .from(chatMeetings)
    .innerJoin(
      chatMembers,
      and(
        eq(chatMembers.chatId, chatMeetings.chatId),
        eq(chatMembers.userId, access.user.id)
      )
    )
    .where(
      and(
        eq(chatMeetings.orgId, access.organisation.id),
        gt(chatMeetings.startsAt, sql`now() - interval '30 days'`)
      )
    )
    .orderBy(asc(chatMeetings.startsAt))
    .limit(200)

/** What the link shows to somebody of the company who was not invited by name. */
export async function readInvitation({ tx }: Workspace, chatId: string) {
  const { rows } = await tx.execute<{
    title: string
    starts_at: string
    minutes: number
    host: string
  }>(sql`select * from open_meeting(${chatId})`)
  const [found] = rows
  if (!found) throw notFound("The meeting")
  const { title, minutes, host } = found
  return { title, minutes, host, startsAt: new Date(found.starts_at) }
}

export async function joinByLink(workspace: Workspace, chatId: string) {
  refuseDemo(workspace.access.user, "join meetings")
  await ask(workspace, sql`select join_meeting(${chatId})`)
}

/**
 * Queues the reminders that are due. Where no process runs beside the app, nothing would happen at
 * that minute while nobody uses it. So the relay is asked to call us then.
 */
export async function attendToMeetings(): Promise<void> {
  const { rows } = await appDatabase().execute<{ chat_id: string; wake_at: string }>(
    sql`select * from meetings_due()`
  )
  if (!relayFiles()) return
  for (const { chat_id, wake_at } of rows) {
    const at = new Date(wake_at).getTime()
    const reply = await fetch(`${relayFiles()}/wake`, {
      method: "PUT",
      headers: { authorization: makeWakeTicket(at) },
      signal: AbortSignal.timeout(5_000),
    }).catch(() => null)
    // Tried again with the next request.
    if (!reply?.ok)
      return logger.warn({ status: reply?.status }, "The relay took no alarm")
    await appDatabase().execute(sql`select meeting_has_alarm(${chat_id}, ${wake_at})`)
  }
}
