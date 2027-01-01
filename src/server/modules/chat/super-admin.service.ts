import "server-only"
import { and, asc, desc, eq, gt, isNotNull, isNull, sql } from "drizzle-orm"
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
import { findMine } from "./keys.service"

/**
 * The owner of the organisation may open any chat of it. That takes an authenticator app, a reason
 * that stays in the history, and a key that only the devices of the owner can open. The server
 * never has it.
 */

function needOwner({ access }: Workspace) {
  if (!access.isOwner) throw notAllowed()
}

/** Without this key nobody can chat, so that no chat stays out of the owner's reach. */
export async function saveAdminKey(
  workspace: Workspace,
  { exchangeKey, ownerKeysId, sealed }: AdminKeyValues
) {
  needOwner(workspace)
  const { tx, access } = workspace
  const orgId = orgOf(workspace)
  if ((await findMine(workspace))?.id !== ownerKeysId)
    throw new AppError("CONFLICT", "Your keys changed meanwhile. Try again.", "key")
  await tx
    .update(chatAdminKeys)
    .set({ replacedAt: sql`now()` })
    .where(and(eq(chatAdminKeys.orgId, orgId), isNull(chatAdminKeys.replacedAt)))
  await tx.insert(chatAdminKeys).values({
    orgId,
    madeBy: access.user.id,
    exchangeKey,
    ownerKeysId,
    backup: sealed,
  })
  await recordHistory(workspace, {
    action: "chat.adminKey",
    entityType: "chat",
    label: access.organisation.name,
  })
}

/**
 * The first one, which the device of the owner makes by itself. It never takes the place of one
 * that works: that needs the password or the app again.
 */
export async function switchChatOn(workspace: Workspace, values: AdminKeyValues) {
  needOwner(workspace)
  await workspace.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`chat admin key ${orgOf(workspace)}`}, 0))`
  )
  if ((await currentAdminKey(workspace))?.ownerKeysId) return
  await saveAdminKey(workspace, values)
}

export async function listAdminKeys(workspace: Workspace) {
  needOwner(workspace)
  return workspace.tx
    .select({
      id: chatAdminKeys.id,
      exchangeKey: chatAdminKeys.exchangeKey,
      ownerKeysId: sql<string>`${chatAdminKeys.ownerKeysId}`,
      sealed: chatAdminKeys.backup,
      createdAt: chatAdminKeys.createdAt,
    })
    .from(chatAdminKeys)
    .where(
      and(eq(chatAdminKeys.orgId, orgOf(workspace)), isNotNull(chatAdminKeys.ownerKeysId))
    )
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
