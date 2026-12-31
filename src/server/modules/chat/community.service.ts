import "server-only"
import { sql } from "drizzle-orm"
import { STATUS_HOURS, type Availability } from "@/shared/chat/chat.schema"
import { appDatabase } from "../../db/client"
import { notAllowed } from "../../errors"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"
import { saveProfile } from "./profiles.service"

/**
 * What belongs to everybody: the announcements of the company, a group for each branch and
 * department, and what people show of their day. Who is in them follows the team by itself, in
 * functions of drizzle/0075_chat_community_security.sql.
 */

/** Brings the groups up to date, at most once a minute. Says whether there is a community. */
export async function syncCommunity({ tx }: Workspace, now = false) {
  const { rows } = await tx.execute<{ active: boolean }>(
    sql`select sync_community(${now}) as active`
  )
  return rows[0].active
}

export async function switchCommunity(workspace: Workspace, on: boolean) {
  const { tx, access } = workspace
  if (!access.isOwner) throw notAllowed()
  await tx.execute(sql`select switch_community(${on})`)
  if (on) await syncCommunity(workspace, true)
  await recordHistory(workspace, {
    action: on ? "chat.communityOn" : "chat.communityOff",
    entityType: "chat",
    label: access.organisation.name,
  })
}

/** The chat in which this person shows their day. Everybody in the team is in it. */
export async function myStatusChat({ tx }: Workspace) {
  const { rows } = await tx.execute<{ id: string }>(sql`select my_status_chat() as id`)
  return rows[0].id
}

export async function listStatuses({ tx, access }: Workspace) {
  const me = access.user.id
  const { rows } = await tx.execute<{
    chat_id: string
    person_id: string
    posts: number
    unseen: number
    last_at: string
  }>(sql`
    select c.id as chat_id, c.source as person_id, count(*)::int as posts, max(g.sent_at) as last_at,
      count(*) filter (where g.sender_id <> ${me} and (m.read_to is null or g.id > m.read_to))::int as unseen
    from chats c
    join chat_members m on m.chat_id = c.id and m.user_id = ${me}
    join memberships t on t.org_id = c.org_id and t.user_id = c.source
    join chat_messages g on g.chat_id = c.id and g.deleted_at is null and g.note is null
      and g.sent_at >= m.joined_at and g.sent_at > now() - make_interval(hours => ${STATUS_HOURS})
    where c.org_id = ${access.organisation.id} and c.kind = 'status'
    group by c.id, m.read_to order by max(g.sent_at) desc`)
  // What was not seen yet comes first.
  rows.sort((a, b) => Number(b.unseen > 0) - Number(a.unseen > 0))
  return rows.map((row) => ({
    chatId: row.chat_id,
    personId: row.person_id,
    posts: row.posts,
    unseen: row.unseen,
    lastAt: new Date(row.last_at),
  }))
}

export async function setAvailability(
  workspace: Workspace,
  { availability, minutes }: { availability: Availability; minutes: number | null }
) {
  await saveProfile(workspace, {
    availability,
    availableAgain:
      availability !== "" && minutes !== null
        ? new Date(Date.now() + minutes * 60_000)
        : null,
  })
}

/** After a day nothing is left of a status, also not for the super admin. */
export const eraseOldStatuses = () =>
  appDatabase().execute(sql`select erase_old_statuses()`)
