import "server-only"
import { and, asc, desc, eq, gt, isNull, sql } from "drizzle-orm"
import type { AdminKeyValues } from "@/shared/chat/chat.schema"
import {
  chatAdminKeys,
  chatKeys,
  chatOpenings,
  chatPersonKeys,
  users,
} from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"
import { currentAdminKey, loadMessages, orgOf } from "./chat.service"

/**
 * The owner of the organisation may open any chat of it. That takes an authenticator app, a reason
 * that stays in the history, and a phrase that only the owner knows. The server never has it.
 */

function needOwner({ access }: Workspace) {
  if (!access.isOwner) throw notAllowed()
}

/** Without this key nobody can chat, so that no chat stays out of the owner's reach. */
export async function saveAdminKey(workspace: Workspace, values: AdminKeyValues) {
  needOwner(workspace)
  const { tx, access } = workspace
  if (await currentAdminKey(workspace))
    await tx
      .update(chatAdminKeys)
      .set({ replacedAt: sql`now()` })
      .where(
        and(eq(chatAdminKeys.orgId, orgOf(workspace)), isNull(chatAdminKeys.replacedAt))
      )
  await tx
    .insert(chatAdminKeys)
    .values({ orgId: orgOf(workspace), madeBy: access.user.id, ...values })
  await recordHistory(workspace, {
    action: "chat.adminKey",
    entityType: "chat",
    label: access.organisation.name,
  })
}

export async function listAdminKeys(workspace: Workspace) {
  needOwner(workspace)
  return workspace.tx
    .select()
    .from(chatAdminKeys)
    .where(eq(chatAdminKeys.orgId, orgOf(workspace)))
    .orderBy(desc(chatAdminKeys.id))
}

export async function listAllChats(workspace: Workspace) {
  needOwner(workspace)
  const { rows } = await workspace.tx.execute<{
    id: string
    name: string
    people: string[]
    messages: string
    last_at: string
  }>(sql`select * from chat_overview()`)
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    people: row.people,
    messages: Number(row.messages),
    lastAt: new Date(row.last_at),
  }))
}

export async function openAsAdmin(workspace: Workspace, chatId: string, reason: string) {
  needOwner(workspace)
  if (!workspace.mfa)
    throw new AppError(
      "NOT_ALLOWED",
      "Opening a chat needs your authenticator app. Set it up under Security and devices, then sign in with it."
    )
  const chat = (await listAllChats(workspace)).find((entry) => entry.id === chatId)
  if (!chat) throw notFound("The chat")
  await workspace.tx.insert(chatOpenings).values({
    orgId: orgOf(workspace),
    chatId,
    openedBy: workspace.access.user.id,
    reason,
  })
  await recordHistory(workspace, {
    action: "chat.opened",
    entityType: "chat",
    entityId: chatId,
    label: chat.name || chat.people.join(", "),
    changes: [{ field: "Reason", before: null, after: reason }],
  })
}

export async function readAsAdmin(
  workspace: Workspace,
  chatId: string,
  before: string | null
) {
  needOwner(workspace)
  const { tx, access } = workspace
  const [opening] = await tx
    .select({ id: chatOpenings.id })
    .from(chatOpenings)
    .where(
      and(
        eq(chatOpenings.chatId, chatId),
        eq(chatOpenings.openedBy, access.user.id),
        gt(chatOpenings.openedAt, sql`now() - interval '30 minutes'`)
      )
    )
    .limit(1)
  if (!opening)
    throw new AppError(
      "NOT_ALLOWED",
      "Write down the reason first. It lasts half an hour."
    )
  const messages = await loadMessages(workspace, chatId, before)
  return {
    messages,
    hasMore: messages.length === 50,
    // Also those who wrote here and are no longer in the chat.
    people: await tx
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(
        sql`${users.id} in (
          select m.user_id from chat_members m where m.chat_id = ${chatId}
          union select w.sender_id from chat_messages w where w.chat_id = ${chatId})`
      )
      .orderBy(asc(users.name)),
    keys: await tx
      .select({
        chatId: chatKeys.chatId,
        version: chatKeys.version,
        adminKeyId: chatKeys.adminKeyId,
        sealed: chatKeys.adminSealed,
        makerSigningKey: chatPersonKeys.signingKey,
      })
      .from(chatKeys)
      .innerJoin(chatPersonKeys, eq(chatPersonKeys.id, chatKeys.madeBy))
      .where(eq(chatKeys.chatId, chatId)),
  }
}
