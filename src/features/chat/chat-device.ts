import {
  ChatDocument,
  SaveChatKeyDocument,
  SendChatMessageDocument,
  type ChatHomeQuery,
  type ChatQuery,
} from "@/graphql/generated/graphql"
import { ApiError, callApi } from "@/lib/api"
import { messageContentSchema, type MessageContent } from "@/shared/chat/chat.schema"
import {
  keyContext,
  makeChatKey,
  messageContext,
  openChatKey,
  openMessage,
  sealChatKey,
  sealMessage,
  type DeviceKeys,
} from "@/shared/chat/crypto"

/** Everything that happens to a message before it leaves this device and after it arrives. */

export type Home = ChatHomeQuery["chatHome"]
export type Chat = ChatQuery["chat"]
export type Message = Chat["messages"][number]
export type ChatKey = Chat["keys"][number]
export type Place = { organisation: string }

/** This person on this device. */
export type Me = { keysId: string; exchangeKey: string; keys: DeviceKeys }

/** What a message turned out to be. "closed" is one this person has no key for. */
export type Opened =
  { state: "open"; content: MessageContent } | { state: "deleted" | "closed" | "broken" }

const chatKeys = new Map<string, Promise<CryptoKey>>()
const contents = new Map<string, Opened>()

export function readyKey(chatId: string, key: ChatKey, me: Me): Promise<CryptoKey> {
  const name = `${chatId} ${key.version} ${me.keysId}`
  let ready = chatKeys.get(name)
  if (!ready) {
    ready = openChatKey(
      key.sealed,
      { exchange: me.keys.exchange, exchangeKey: me.exchangeKey },
      key.makerSigningKey,
      keyContext(chatId, key.version, me.keysId)
    )
    chatKeys.set(name, ready)
    ready.catch(() => chatKeys.delete(name))
  }
  return ready
}

/** Reads one message with its key. Whatever was changed on the way does not open. */
export async function openWith(
  chatId: string,
  message: Message,
  key: CryptoKey
): Promise<Opened> {
  if (message.sealed === null) return { state: "deleted" }
  const { version, senderKeysId, clientId, signingKey, sealed } = message
  try {
    const context = messageContext(chatId, version, senderKeysId, clientId)
    const content = messageContentSchema.parse(
      await openMessage(sealed!, key, signingKey, context)
    )
    return { state: "open", content }
  } catch {
    return { state: "broken" }
  }
}

export async function openAll(
  chatId: string,
  messages: Message[],
  keys: ChatKey[],
  me: Me
): Promise<Record<string, Opened>> {
  const opened = await Promise.all(
    messages.map(async (message): Promise<[string, Opened]> => {
      const name = `${message.id} ${message.sealed === null} ${me.keysId}`
      const known = contents.get(name)
      if (known) return [message.id, known]
      const key = keys.find((entry) => entry.version === message.version)
      const result: Opened =
        message.sealed === null
          ? { state: "deleted" }
          : key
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
    sealChatKey(
      chatKey,
      exchangeKey,
      me.keys.signing,
      keyContext(chatId, version, receiverId)
    )
  await callApi(SaveChatKeyDocument, {
    at,
    id: chatId,
    values: {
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
 * Encrypts and sends. Somebody may join, leave or change their keys at the same moment. The server
 * then refuses, and this looks again and uses a key that fits.
 */
export async function sendContent(
  at: Place,
  chatId: string,
  clientId: string,
  content: MessageContent,
  adminKey: NonNullable<Home["adminKey"]>,
  me: Me
) {
  for (let tries = 1; ; tries++) {
    try {
      let { chat } = await callApi(ChatDocument, { at, id: chatId })
      if (!chat.keyFits) {
        await makeNewKey(at, chatId, chat, adminKey, me)
        chat = (await callApi(ChatDocument, { at, id: chatId })).chat
      }
      const { version } = chat
      const key = chat.keys.find((entry) => entry.version === version)
      if (!key) throw new ApiError("Open the chat again, then send it.", "CONFLICT")
      const sealed = await sealMessage(
        content,
        await readyKey(chatId, key, me),
        me.keys.signing,
        messageContext(chatId, version, me.keysId, clientId)
      )
      return await callApi(SendChatMessageDocument, {
        at,
        id: chatId,
        values: { clientId, version, sealed },
      })
    } catch (error) {
      if (tries === 3 || !isAboutTheKey(error)) throw error
    }
  }
}
