import {
  ChatDocument,
  ChatHomeDocument,
  EditChatMessageDocument,
  ReactToChatMessageDocument,
  SaveChatKeyDocument,
  SendChatMessageDocument,
  type ChatHomeQuery,
  type ChatQuery,
} from "@/graphql/generated/graphql"
import { ApiError, callApi } from "@/lib/api"
import {
  messageContentSchema,
  reactionSchema,
  type MessageContent,
  type Reaction,
} from "@/shared/chat/chat.schema"
import {
  keyContext,
  makeChatKey,
  messageContext,
  reactionContext,
  openChatKey,
  openMessage,
  sealFor,
  sealMessage,
  type DeviceKeys,
  type Receiver,
} from "@/shared/chat/crypto"
import { readMyKeys } from "./my-keys"
import { needClean } from "./word-filter"

/** Everything that happens to a message before it leaves this device and after it arrives. */

export type Home = ChatHomeQuery["chatHome"]
export type Chat = ChatQuery["chat"]
export type Message = Chat["messages"][number]
export type ChatKey = Chat["keys"][number]
export type Person = Home["people"][number]
export type Entry = Home["chats"][number]
export type Place = { organisation: string }

/** This person on this device. */
export type Me = {
  keysId: string
  exchangeKey: string
  signingKey: string
  keys: DeviceKeys
  deviceId: string
  /** Also the keys they had before, for older messages. */
  sets: ReadonlyMap<string, Receiver>
}

/** What a message turned out to be. "closed" is one this person has no key for. */
export type Opened =
  { state: "open"; content: MessageContent } | { state: "deleted" | "closed" | "broken" }

const chatKeys = new Map<string, Promise<CryptoKey>>()
const contents = new Map<string, Opened>()

export function readyKey(chatId: string, key: ChatKey, me: Me): Promise<CryptoKey> {
  const name = `${chatId} ${key.version} ${key.keysId}`
  const mine = me.sets.get(key.keysId)
  if (!mine) return Promise.reject(new Error("This device does not have that key"))
  let ready = chatKeys.get(name)
  if (!ready) {
    ready = openChatKey(
      key.sealed,
      mine,
      key.makerSigningKey,
      keyContext(chatId, key.version, key.keysId)
    )
    chatKeys.set(name, ready)
    ready.catch(() => chatKeys.delete(name))
  }
  return ready
}

/** Reads one message with its key. Whatever was changed on the way does not open. */
export async function openWith(
  chatId: string,
  message: Pick<
    Message,
    "version" | "senderKeysId" | "clientId" | "signingKey" | "sealed"
  >,
  key: CryptoKey
): Promise<Opened> {
  const { version, senderKeysId, clientId, signingKey, sealed } = message
  if (sealed === null || version === null || !senderKeysId || !signingKey)
    return { state: "deleted" }
  try {
    const context = messageContext(chatId, version, senderKeysId, clientId)
    const content = messageContentSchema.parse(
      await openMessage(sealed, key, signingKey, context)
    )
    return { state: "open", content }
  } catch {
    return { state: "broken" }
  }
}

/** Differs for every encryption, so a changed message is opened again. */
export const markOf = ({ sealed }: { sealed: string | null }) =>
  sealed === null ? "gone" : sealed.slice(-24)

export async function openAll(
  chatId: string,
  messages: Message[],
  keys: ChatKey[],
  me: Me
): Promise<Record<string, Opened>> {
  const opened = await Promise.all(
    messages.map(async (message): Promise<[string, Opened]> => {
      const name = `${message.id} ${markOf(message)} ${me.keysId}`
      const known = contents.get(name)
      if (known) return [message.id, known]
      const key = keys.find((entry) => entry.version === message.version)
      const result: Opened =
        message.sealed === null
          ? { state: "deleted" }
          : key && me.sets.has(key.keysId)
            ? await readyKey(chatId, key, me).then(
                (ready) => openWith(chatId, message, ready),
                () => ({ state: "broken" })
              )
            : { state: "closed" }
      if (result.state === "open") contents.set(name, result)
      return [message.id, result]
    })
  )
  return Object.fromEntries(opened)
}

/** A new key for the chat, sealed for each person in it and for the super admin. */
async function makeNewKey(
  at: Place,
  chatId: string,
  chat: Chat,
  adminKey: NonNullable<Home["adminKey"]>,
  me: Me
) {
  const chatKey = makeChatKey()
  const version = chat.version + 1
  const seal = (exchangeKey: string, receiverId: string) =>
    sealFor(
      chatKey,
      exchangeKey,
      me.keys.signing,
      keyContext(chatId, version, receiverId)
    )
  await callApi(SaveChatKeyDocument, {
    at,
    id: chatId,
    values: {
      keysId: me.keysId,
      version,
      copies: await Promise.all(
        chat.receivers.map(async ({ keysId, exchangeKey }) => ({
          keysId,
          sealed: await seal(exchangeKey, keysId),
        }))
      ),
      adminKeyId: adminKey.id,
      adminSealed: await seal(adminKey.exchangeKey, adminKey.id),
    },
  })
}

const isAboutTheKey = (error: unknown) =>
  error instanceof ApiError && error.code === "CONFLICT" && error.field === "key"

/**
 * Runs `work` with the key that everybody in the chat has now. Somebody may join, leave or change
 * their keys at the same moment. The server then refuses, and this looks again.
 */
export async function withFittingKey<Result>(
  inChat: InChat,
  work: (version: number, key: CryptoKey, me: Me) => Promise<Result>
): Promise<Result> {
  const { at, chatId } = inChat
  let { adminKey, me } = inChat
  for (let tries = 1; ; tries++) {
    try {
      let { chat } = await callApi(ChatDocument, { at, id: chatId })
      // Another device of this person made newer keys. What is signed with the old ones is refused.
      if (chat.myKeysId !== me.keysId) me = await readMyKeys(at)
      if (!chat.keyFits) {
        await makeNewKey(at, chatId, chat, adminKey, me)
        chat = (await callApi(ChatDocument, { at, id: chatId })).chat
      }
      const { version } = chat
      const key = chat.keys.find((entry) => entry.version === version)
      if (!key) throw new ApiError("Open the chat again, then send it.", "CONFLICT")
      return await work(version, await readyKey(chatId, key, me), me)
    } catch (error) {
      if (tries === 3 || !isAboutTheKey(error)) throw error
      const { chatHome } = await callApi(ChatHomeDocument, { at })
      adminKey = chatHome.adminKey ?? adminKey
    }
  }
}

/** Everything needed to write in one chat. */
export type InChat = {
  at: Place
  chatId: string
  adminKey: NonNullable<Home["adminKey"]>
  me: Me
}

const seal = (
  { chatId, me }: Pick<InChat, "chatId" | "me">,
  version: number,
  key: CryptoKey,
  clientId: string,
  content: MessageContent
) =>
  sealMessage(
    content,
    key,
    me.keys.signing,
    messageContext(chatId, version, me.keysId, clientId)
  )

export const sendContent = (chat: InChat, clientId: string, content: MessageContent) =>
  withFittingKey(chat, async (version, key, me) => {
    needClean(content)
    const { chatId } = chat
    const sealed = await seal({ chatId, me }, version, key, clientId, content)
    const values = {
      keysId: me.keysId,
      clientId,
      version,
      sealed,
      fileId: content.file?.id,
      roomId: content.call?.room?.id,
    }
    return callApi(SendChatMessageDocument, { at: chat.at, id: chat.chatId, values })
  })

export const changeContent = (
  chat: InChat,
  { id, clientId }: Message,
  content: MessageContent
) =>
  withFittingKey(chat, async (version, key, me) => {
    needClean(content)
    const { chatId } = chat
    const sealed = await seal({ chatId, me }, version, key, clientId, content)
    return callApi(EditChatMessageDocument, {
      at: chat.at,
      id,
      values: { keysId: me.keysId, version, sealed },
    })
  })

export const sendReaction = (chat: InChat, messageId: string, emoji: Reaction | null) =>
  emoji === null
    ? callApi(ReactToChatMessageDocument, { at: chat.at, id: messageId, values: null })
    : withFittingKey(chat, async (version, key, { keysId, keys }) => {
        const context = reactionContext(chat.chatId, version, keysId, messageId)
        const sealed = await sealMessage({ emoji }, key, keys.signing, context)
        return callApi(ReactToChatMessageDocument, {
          at: chat.at,
          id: messageId,
          values: { keysId, version, sealed },
        })
      })

export type OpenedReaction = { messageId: string; userId: string; emoji: Reaction }

/** Whatever does not open, or is not one of the known signs, is left out. */
export async function openReactions(
  chatId: string,
  reactions: Chat["reactions"],
  keys: ChatKey[],
  me: Me
): Promise<OpenedReaction[]> {
  const opened = await Promise.all(
    reactions.map(async (one) => {
      const { messageId, userId, version, keysId, sealed, signingKey } = one
      const key = keys.find((entry) => entry.version === version)
      if (!key) return []
      try {
        const context = reactionContext(chatId, version, keysId, messageId)
        const ready = await readyKey(chatId, key, me)
        const { emoji } = reactionSchema.parse(
          await openMessage(sealed, ready, signingKey, context)
        )
        return [{ messageId, userId, emoji }]
      } catch {
        return []
      }
    })
  )
  return opened.flat()
}
