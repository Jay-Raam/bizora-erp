import "server-only"
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm"
import {
  EDIT_MINUTES,
  STATUS_HOURS,
  type ChatKeysValues,
  type LockedKeysValues,
  type NewChatKey,
  type NewMessage,
  type SealedAgain,
} from "@/shared/chat/chat.schema"
import { relayUrl } from "@/shared/relay"
import {
  chatAdminKeys,
  chatBackups,
  chatKeyCopies,
  chatKeys,
  chatMembers,
  chatMessages,
  chatPersonKeys,
  chatReactions,
  chats,
  chatSeen,
  memberships,
  users,
} from "../../db/schema"
import { AppError, notFound } from "../../errors"
import { decrypt, encrypt, hashCode, isSame } from "../../security/crypto"
import { makeRelayTicket } from "../../security/relay-ticket"
import { limitRate } from "../../security/rate-limit"
import { refuseDemo } from "../access/demo"
import type { Workspace } from "../access/workspace"
import { listStatuses, syncCommunity } from "./community.service"
import { keepWithMessage } from "./files.service"
import { listMeetings } from "./meetings.service"
import { listPeople } from "./profiles.service"
import { hasRooms } from "./rooms.service"
import { queueChatNotices } from "../push/push.service"
import { nameOrLeft } from "../team/person-name"

/**
 * The server passes sealed messages on and never opens one: it does not have the keys. The rules in
 * drizzle/0067_chat_security.sql keep each chat to its own people, whatever is asked here.
 */

export const orgOf = ({ access }: Workspace) => access.organisation.id
const meOf = ({ access }: Workspace) => access.user.id
const PAGE = 50

// ---------- Keys of a person ----------

const backupContext = (keysId: string) => `chat-backup:${keysId}`
const hashProof = (proof: string, keysId: string) => hashCode(proof, `chat-pin:${keysId}`)

async function findMine(workspace: Workspace) {
  const [mine] = await workspace.tx
    .select({
      id: chatPersonKeys.id,
      exchangeKey: chatPersonKeys.exchangeKey,
      signingKey: chatPersonKeys.signingKey,
      salt: chatBackups.salt,
      proofHash: chatBackups.proofHash,
      sealed: chatBackups.sealed,
    })
    .from(chatPersonKeys)
    .innerJoin(chatBackups, eq(chatBackups.keysId, chatPersonKeys.id))
    .where(
      and(
        eq(chatPersonKeys.orgId, orgOf(workspace)),
        eq(chatPersonKeys.userId, meOf(workspace)),
        isNull(chatPersonKeys.replacedAt)
      )
    )
  return mine
}

/** The first keys, or new ones after the PIN was forgotten. Older messages then stay closed. */
export async function saveKeys(workspace: Workspace, values: ChatKeysValues) {
  const { tx } = workspace
  const place = { orgId: orgOf(workspace), userId: meOf(workspace) }
  const old = await findMine(workspace)
  if (old) {
    await tx.delete(chatBackups).where(eq(chatBackups.keysId, old.id))
    await tx
      .update(chatPersonKeys)
      .set({ replacedAt: sql`now()` })
      .where(eq(chatPersonKeys.id, old.id))
  }
  const [{ id }] = await tx
    .insert(chatPersonKeys)
    .values({
      ...place,
      exchangeKey: values.exchangeKey,
      signingKey: values.signingKey,
    })
    .returning({ id: chatPersonKeys.id })
  await tx
    .insert(chatBackups)
    .values({ ...place, keysId: id, ...lockedAgain(id, values) })
  return id
}

/** Locked by the PIN already. Once more with the key of the server, which no database copy has. */
const lockedAgain = (keysId: string, { salt, proof, backup }: LockedKeysValues) => ({
  salt,
  proofHash: hashProof(proof, keysId),
  sealed: encrypt(backup, backupContext(keysId)),
})

/** Hands out the locked backup, only to somebody who knows the PIN. */
export async function openBackup(workspace: Workspace, proof: string) {
  await limitRate("chatPin", `${orgOf(workspace)}:${meOf(workspace)}`)
  const mine = await findMine(workspace)
  if (!mine) throw notFound("Your chat PIN")
  if (!isSame(mine.proofHash, hashProof(proof, mine.id)))
    throw new AppError("INVALID", "That is not your chat PIN.", "pin")
  return { mine, backup: decrypt(mine.sealed, backupContext(mine.id)) }
}

export async function changePin(
  workspace: Workspace,
  oldProof: string,
  values: LockedKeysValues
) {
  const { mine } = await openBackup(workspace, oldProof)
  await workspace.tx
    .update(chatBackups)
    .set(lockedAgain(mine.id, values))
    .where(eq(chatBackups.keysId, mine.id))
}

// ---------- The list of chats ----------

export async function currentAdminKey(workspace: Workspace) {
  const [key] = await workspace.tx
    .select()
    .from(chatAdminKeys)
    .where(
      and(eq(chatAdminKeys.orgId, orgOf(workspace)), isNull(chatAdminKeys.replacedAt))
    )
  return key as typeof chatAdminKeys.$inferSelect | undefined
}

const messageFields = {
  id: chatMessages.id,
  chatId: chatMessages.chatId,
  note: chatMessages.note,
  editedAt: chatMessages.editedAt,
  version: chatMessages.version,
  senderId: chatMessages.senderId,
  senderKeysId: chatMessages.senderKeysId,
  signingKey: chatPersonKeys.signingKey,
  clientId: chatMessages.clientId,
  sealed: chatMessages.sealed,
  sentAt: chatMessages.sentAt,
}

export async function loadHome(workspace: Workspace) {
  const { tx, access } = workspace
  const [mine, adminKey] = [await findMine(workspace), await currentAdminKey(workspace)]
  const about = {
    isOwner: access.isOwner,
    isDemo: access.user.demo ?? false,
    hasRooms: hasRooms() && !access.user.demo,
    maySendFiles: relayUrl() !== "" && !access.user.demo,
    adminKey: adminKey ?? null,
    mine: mine ?? null,
  }
  if (!mine || !adminKey)
    return {
      ...about,
      me: null,
      people: [],
      chats: [],
      statuses: [],
      meetings: [],
      hasCommunity: false,
    }

  await noteThatIAmHere(workspace)
  const hasCommunity = await syncCommunity(workspace)
  const people = await listPeople(workspace)

  // Direct chats have one other person. Their name stays when they leave the team, as "left".
  const other = sql`(select m.user_id from chat_members m
    where m.chat_id = ${chats.id} and m.user_id <> ${meOf(workspace)} limit 1)`
  const list = await tx
    .select({
      id: chats.id,
      kind: chats.kind,
      personId: sql<string | null>`case when ${chats.kind} = 'direct' then ${other} end`,
      name: sql<string>`case when ${chats.kind} = 'direct' then ${nameOrLeft} else ${chats.name} end`,
      pinned: sql<boolean>`${chatMembers.pinnedAt} is not null`,
      muted: chatMembers.muted,
      unread: unreadOf(workspace),
      /** Nothing was written since this person came in, so the last message is not for them. */
      isNew: sql<boolean>`${chatMessages.sentAt} < ${chatMembers.joinedAt}`,
      last: messageFields,
    })
    .from(chats)
    .innerJoin(
      chatMembers,
      and(eq(chatMembers.chatId, chats.id), eq(chatMembers.userId, meOf(workspace)))
    )
    .innerJoin(chatMessages, eq(chatMessages.id, chats.lastMessageId))
    .leftJoin(chatPersonKeys, eq(chatPersonKeys.id, chatMessages.senderKeysId))
    .leftJoin(users, and(eq(chats.kind, "direct"), eq(users.id, other)))
    .where(and(eq(chats.orgId, orgOf(workspace)), ne(chats.kind, "status")))
    .orderBy(sql`${chatMembers.pinnedAt} is null`, desc(chats.lastMessageId))
    .limit(500)
  const keys = await keysFor(
    workspace,
    mine.id,
    list.map((chat) => chat.id)
  )
  return {
    ...about,
    hasCommunity,
    statuses: await listStatuses(workspace),
    meetings: await listMeetings(workspace),
    me: people.find((person) => person.id === meOf(workspace)) ?? null,
    people: people.filter((person) => person.id !== meOf(workspace)),
    chats: list.map((chat) => ({
      ...chat,
      key:
        keys.find((key) => key.chatId === chat.id && key.version === chat.last.version) ??
        null,
    })),
  }
}

/** The columns are written out, because a query of one table would leave the table's name away. */
const unreadOf = (
  workspace: Workspace
) => sql<number>`(select count(*)::int from chat_messages g
  where g.chat_id = chat_members.chat_id and g.sender_id <> ${meOf(workspace)}
    and g.deleted_at is null and g.note is null and g.sent_at >= chat_members.joined_at
    and not exists (select 1 from chats s where s.id = g.chat_id and s.kind = 'status')
    and (chat_members.read_to is null or g.id > chat_members.read_to))`

/** The address of the relay with a ticket for it, when there is one. */
export function openLine(workspace: Workspace) {
  const url = relayUrl()
  return url === ""
    ? null
    : {
        url,
        ticket: makeRelayTicket(orgOf(workspace), meOf(workspace)),
        me: meOf(workspace),
      }
}

/** For the small number beside "Chat" on every page. */
export async function countUnread(workspace: Workspace) {
  await noteThatIAmHere(workspace)
  const rows = await workspace.tx
    .select({ unread: unreadOf(workspace) })
    .from(chatMembers)
    .where(
      and(
        eq(chatMembers.muted, false),
        eq(chatMembers.orgId, orgOf(workspace)),
        eq(chatMembers.userId, meOf(workspace))
      )
    )
  return rows.reduce((sum, { unread }) => sum + unread, 0)
}

async function noteThatIAmHere(workspace: Workspace) {
  await workspace.tx
    .insert(chatSeen)
    .values({ orgId: orgOf(workspace), userId: meOf(workspace) })
    .onConflictDoUpdate({
      target: [chatSeen.orgId, chatSeen.userId],
      set: { seenAt: sql`now()` },
      // Asked every few seconds, written less often.
      setWhere: lt(chatSeen.seenAt, sql`now() - interval '15 seconds'`),
    })
  await noteDelivered(workspace)
}

/** Whatever this device asks for has reached it, which is the second tick of the sender. */
const noteDelivered = (workspace: Workspace) =>
  workspace.tx.execute(sql`
    update chat_members m set delivered_to = c.last_message_id from chats c
    where c.id = m.chat_id and m.org_id = ${orgOf(workspace)} and m.user_id = ${meOf(workspace)}
      and c.last_message_id is not null
      and (m.delivered_to is null or m.delivered_to < c.last_message_id)`)

/** The keys of these chats, each sealed for the person who asks. */
async function keysFor(workspace: Workspace, keysId: string, chatIds: string[]) {
  if (chatIds.length === 0) return []
  return workspace.tx
    .select({
      chatId: chatKeys.chatId,
      version: chatKeys.version,
      sealed: chatKeyCopies.sealed,
      makerSigningKey: chatPersonKeys.signingKey,
    })
    .from(chatKeyCopies)
    .innerJoin(
      chatKeys,
      and(
        eq(chatKeys.chatId, chatKeyCopies.chatId),
        eq(chatKeys.version, chatKeyCopies.version)
      )
    )
    .innerJoin(chatPersonKeys, eq(chatPersonKeys.id, chatKeys.madeBy))
    .where(and(inArray(chatKeyCopies.chatId, chatIds), eq(chatKeyCopies.keysId, keysId)))
}

// ---------- One chat ----------

export async function startDirect(workspace: Workspace, personId: string) {
  const { tx } = workspace
  const [person] = await tx
    .select({ id: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.orgId, orgOf(workspace)), eq(memberships.userId, personId)))
  if (!person || personId === meOf(workspace)) throw notFound("The person")
  const { rows } = await tx.execute<{ id: string }>(
    sql`select start_direct_chat(${personId}) as id`
  )
  return rows[0].id
}

/** The chat, when this person is in it. `hold` keeps others from sending at the same moment. */
export async function findChat(workspace: Workspace, chatId: string, hold = false) {
  const query = workspace.tx
    .select({ kind: chats.kind, joinedAt: chatMembers.joinedAt })
    .from(chats)
    .innerJoin(
      chatMembers,
      and(eq(chatMembers.chatId, chats.id), eq(chatMembers.userId, meOf(workspace)))
    )
    .where(and(eq(chats.orgId, orgOf(workspace)), eq(chats.id, chatId)))
  const [chat] = await (hold ? query.for("update", { of: chats }) : query)
  if (!chat) throw notFound("The chat")
  return chat
}

/** Who gets the next key: everybody in the chat who is still in the team. */
const findReceivers = ({ tx }: Workspace, chatId: string) =>
  tx
    .select({
      userId: chatMembers.userId,
      keysId: chatPersonKeys.id,
      exchangeKey: chatPersonKeys.exchangeKey,
      signingKey: chatPersonKeys.signingKey,
    })
    .from(chatMembers)
    .innerJoin(
      memberships,
      and(
        eq(memberships.orgId, chatMembers.orgId),
        eq(memberships.userId, chatMembers.userId)
      )
    )
    .innerJoin(
      chatPersonKeys,
      and(
        eq(chatPersonKeys.orgId, chatMembers.orgId),
        eq(chatPersonKeys.userId, chatMembers.userId),
        isNull(chatPersonKeys.replacedAt)
      )
    )
    .where(eq(chatMembers.chatId, chatId))

/** Whether the newest key still fits: made for exactly these people and this super admin. */
async function findKeyState(workspace: Workspace, chatId: string) {
  const { tx } = workspace
  const receivers = await findReceivers(workspace, chatId)
  const adminKey = await currentAdminKey(workspace)
  const [latest] = await tx
    .select()
    .from(chatKeys)
    .where(eq(chatKeys.chatId, chatId))
    .orderBy(desc(chatKeys.version))
    .limit(1)
  if (!latest) return { receivers, adminKey, version: 0, fits: false }
  const copies = await tx
    .select({ keysId: chatKeyCopies.keysId })
    .from(chatKeyCopies)
    .where(
      and(eq(chatKeyCopies.chatId, chatId), eq(chatKeyCopies.version, latest.version))
    )
  return {
    receivers,
    adminKey,
    version: latest.version,
    fits:
      latest.adminKeyId === adminKey?.id &&
      sameSet(
        copies.map((copy) => copy.keysId),
        receivers.map((receiver) => receiver.keysId)
      ),
  }
}

const sameSet = (a: string[], b: string[]) =>
  new Set(a).size === a.length && a.length === b.length && a.every((id) => b.includes(id))

/** `since` is when the person joined: a group does not show them what was said before. */
export const loadMessages = (
  { tx }: Workspace,
  chatId: string,
  before: string | null,
  since?: Date
) =>
  tx
    .select(messageFields)
    .from(chatMessages)
    .leftJoin(chatPersonKeys, eq(chatPersonKeys.id, chatMessages.senderKeysId))
    .where(
      and(
        eq(chatMessages.chatId, chatId),
        before ? lt(chatMessages.id, before) : undefined,
        since ? gte(chatMessages.sentAt, since) : undefined
      )
    )
    .orderBy(desc(chatMessages.id))
    .limit(PAGE)

export async function loadChat(
  workspace: Workspace,
  chatId: string,
  before: string | null
) {
  const { kind, joinedAt } = await findChat(workspace, chatId)
  const mine = await findMine(workspace)
  const { receivers, version, fits } = await findKeyState(workspace, chatId)
  const messages = await loadMessages(
    workspace,
    chatId,
    before,
    kind === "status" ? laterOf(joinedAt, aDayAgo()) : joinedAt
  )
  return {
    messages,
    hasMore: messages.length === PAGE,
    keys: mine ? await keysFor(workspace, mine.id, [chatId]) : [],
    version,
    keyFits: fits,
    receivers,
    reactions: await loadReactions(
      workspace,
      messages.map((message) => message.id)
    ),
    iAmAdmin:
      (kind === "group" || kind === "channel" || kind === "meeting") &&
      (await isGroupAdmin(workspace, chatId)),
    mayWrite: await mayWrite(workspace, chatId),
    members: await workspace.tx
      .select({
        userId: chatMembers.userId,
        isAdmin: chatMembers.isAdmin,
        deliveredTo: chatMembers.deliveredTo,
        readTo: chatMembers.readTo,
      })
      .from(chatMembers)
      .innerJoin(
        memberships,
        and(
          eq(memberships.orgId, chatMembers.orgId),
          eq(memberships.userId, chatMembers.userId)
        )
      )
      .where(eq(chatMembers.chatId, chatId))
      .orderBy(desc(chatMembers.isAdmin), asc(chatMembers.joinedAt)),
  }
}

const aDayAgo = () => new Date(Date.now() - STATUS_HOURS * 60 * 60_000)
const laterOf = (a: Date, b: Date) => (a > b ? a : b)

/** In announcements only some people write, and in a status only its owner. */
async function mayWrite({ tx }: Workspace, chatId: string) {
  const { rows } = await tx.execute<{ yes: boolean }>(
    sql`select app_may_write(${chatId}) as yes`
  )
  return rows[0].yes
}

export async function needMayWrite(workspace: Workspace, chatId: string) {
  if (!(await mayWrite(workspace, chatId)))
    throw new AppError("NOT_ALLOWED", "Only chosen people write here.")
}

async function isGroupAdmin({ tx }: Workspace, chatId: string) {
  const { rows } = await tx.execute<{ yes: boolean }>(
    sql`select is_chat_admin(${chatId}) as yes`
  )
  return rows[0].yes
}

const loadReactions = async ({ tx }: Workspace, messageIds: string[]) =>
  messageIds.length === 0
    ? []
    : tx
        .select({
          messageId: chatReactions.messageId,
          userId: chatReactions.userId,
          keysId: chatReactions.keysId,
          version: chatReactions.version,
          sealed: chatReactions.sealed,
          signingKey: chatPersonKeys.signingKey,
        })
        .from(chatReactions)
        .innerJoin(chatPersonKeys, eq(chatPersonKeys.id, chatReactions.keysId))
        .where(inArray(chatReactions.messageId, messageIds))

export async function saveChatKey(
  workspace: Workspace,
  chatId: string,
  { version, copies, adminKeyId, adminSealed }: NewChatKey
) {
  const { tx } = workspace
  await findChat(workspace, chatId, true)
  const mine = await findMine(workspace)
  const state = await findKeyState(workspace, chatId)
  // Somebody else was faster, or a person got new keys meanwhile. The device looks again.
  if (
    !mine ||
    state.fits ||
    version !== state.version + 1 ||
    adminKeyId !== state.adminKey?.id ||
    !sameSet(
      copies.map((copy) => copy.keysId),
      state.receivers.map((receiver) => receiver.keysId)
    )
  )
    throw changedMeanwhile()
  const place = { orgId: orgOf(workspace), chatId, version }
  await tx.insert(chatKeys).values({ ...place, madeBy: mine.id, adminKeyId, adminSealed })
  await tx.insert(chatKeyCopies).values(copies.map((copy) => ({ ...place, ...copy })))
}

const changedMeanwhile = () =>
  new AppError("CONFLICT", "The people of this chat changed. Try again.", "key")

/** Holds the chat, and makes sure that what comes now is sealed with the key everybody has. */
async function needFittingKey(workspace: Workspace, chatId: string, version: number) {
  await limitRate("chatSend", meOf(workspace))
  await findChat(workspace, chatId, true)
  const mine = await findMine(workspace)
  const state = await findKeyState(workspace, chatId)
  if (!mine || !state.fits || state.version !== version) throw changedMeanwhile()
  return { mine, receivers: state.receivers }
}

export async function sendMessage(
  workspace: Workspace,
  chatId: string,
  { clientId, version, sealed, fileId, roomId }: NewMessage
) {
  const { tx } = workspace
  const { mine, receivers } = await needFittingKey(workspace, chatId, version)
  await needMayWrite(workspace, chatId)
  if (receivers.length < 2)
    throw new AppError(
      "CONFLICT",
      "There is nobody here who could read it. The others need a chat PIN first."
    )
  const [message] = await tx
    .insert(chatMessages)
    .values({
      orgId: orgOf(workspace),
      chatId,
      version,
      senderId: meOf(workspace),
      senderKeysId: mine.id,
      clientId,
      sealed,
    })
    .onConflictDoNothing({ target: [chatMessages.chatId, chatMessages.clientId] })
    .returning({ id: chatMessages.id })
  // The same message once more, because the first answer got lost on the way.
  if (!message) return
  if (fileId) await keepWithMessage(workspace, chatId, fileId, message.id)
  await tx.update(chats).set({ lastMessageId: message.id }).where(eq(chats.id, chatId))
  // "Priya started a call" instead of "Priya sent a message".
  if (roomId) await tx.execute(sql`select queue_room_notice(${roomId})`)
  else await queueChatNotices(workspace, message.id)
}

/** Rings a phone on which the app is closed. The call itself needs nothing from the server. */
export async function ringPerson(workspace: Workspace, chatId: string, video: boolean) {
  refuseDemo(workspace.access.user, "call anybody")
  await limitRate("chatCall", meOf(workspace))
  const { kind } = await findChat(workspace, chatId)
  if (kind !== "direct") throw notFound("The chat")
  await workspace.tx.execute(sql`select queue_call_notice(${chatId}, ${video})`)
}

export async function deleteMessage(workspace: Workspace, id: string) {
  const [gone] = await workspace.tx
    .update(chatMessages)
    .set({ sealed: null, deletedAt: sql`now()` })
    .where(
      and(
        eq(chatMessages.id, id),
        eq(chatMessages.senderId, meOf(workspace)),
        isNull(chatMessages.note)
      )
    )
    .returning({ id: chatMessages.id })
  if (!gone) throw notFound("The message")
  // Reactions of other people go as well: they would say something about the text.
  await workspace.tx.delete(chatReactions).where(eq(chatReactions.messageId, id))
}

const findMessage = async ({ tx }: Workspace, id: string) => {
  const [message] = await tx
    .select({ chatId: chatMessages.chatId })
    .from(chatMessages)
    .where(
      and(
        eq(chatMessages.id, id),
        isNull(chatMessages.note),
        isNull(chatMessages.deletedAt)
      )
    )
  if (!message) throw notFound("The message")
  return message
}

export async function editMessage(
  workspace: Workspace,
  id: string,
  { version, sealed }: SealedAgain
) {
  const { chatId } = await findMessage(workspace, id)
  const { mine } = await needFittingKey(workspace, chatId, version)
  const [changed] = await workspace.tx
    .update(chatMessages)
    .set({ version, sealed, senderKeysId: mine.id, editedAt: sql`now()` })
    .where(
      and(
        eq(chatMessages.id, id),
        eq(chatMessages.senderId, meOf(workspace)),
        isNull(chatMessages.deletedAt),
        gt(chatMessages.sentAt, sql`now() - make_interval(mins => ${EDIT_MINUTES})`)
      )
    )
    .returning({ id: chatMessages.id })
  if (!changed)
    throw new AppError(
      "NOT_ALLOWED",
      `You can change your own messages, up to ${EDIT_MINUTES} minutes after sending.`
    )
}

/** One for each person. Null takes it away. */
export async function react(
  workspace: Workspace,
  id: string,
  values: SealedAgain | null
) {
  const { tx } = workspace
  const { chatId } = await findMessage(workspace, id)
  if (!values) {
    await findChat(workspace, chatId)
    await tx
      .delete(chatReactions)
      .where(
        and(eq(chatReactions.messageId, id), eq(chatReactions.userId, meOf(workspace)))
      )
    return
  }
  const { mine } = await needFittingKey(workspace, chatId, values.version)
  const sealed = { keysId: mine.id, ...values }
  await tx
    .insert(chatReactions)
    .values({
      orgId: orgOf(workspace),
      chatId,
      messageId: id,
      userId: meOf(workspace),
      ...sealed,
    })
    .onConflictDoUpdate({
      target: [chatReactions.messageId, chatReactions.userId],
      set: sealed,
    })
}

/** Only for the person themselves: nobody else learns that they pinned or muted a chat. */
export async function arrangeChat(
  workspace: Workspace,
  chatId: string,
  { pinned, muted }: { pinned: boolean; muted: boolean }
) {
  await findChat(workspace, chatId)
  await workspace.tx
    .update(chatMembers)
    .set({
      pinnedAt: pinned ? sql`coalesce(${chatMembers.pinnedAt}, now())` : null,
      muted,
    })
    .where(and(eq(chatMembers.chatId, chatId), eq(chatMembers.userId, meOf(workspace))))
}

export async function markRead(workspace: Workspace, chatId: string, to: string) {
  const { tx } = workspace
  await findChat(workspace, chatId)
  const [message] = await tx
    .select({ id: chatMessages.id })
    .from(chatMessages)
    .where(and(eq(chatMessages.chatId, chatId), eq(chatMessages.id, to)))
  if (!message) throw notFound("The message")
  await tx
    .update(chatMembers)
    .set({ readTo: to })
    .where(
      and(
        eq(chatMembers.chatId, chatId),
        eq(chatMembers.userId, meOf(workspace)),
        or(isNull(chatMembers.readTo), sql`not ${gt(chatMembers.readTo, to)}`)
      )
    )
}
