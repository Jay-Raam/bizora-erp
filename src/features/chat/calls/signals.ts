import { ChatDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import {
  callSignalSchema,
  type CallSignal,
  type NewCallSignal,
} from "@/shared/chat/chat.schema"
import { callContext, openMessage, sealMessage } from "@/shared/chat/crypto"
import {
  readyKey,
  withFittingKey,
  type Chat,
  type InChat,
  type Me,
  type Place,
} from "../chat-device"

/**
 * The words with which two devices set up a call. They are encrypted with the key of the chat and
 * signed by the person. They hold the fingerprints that the call is encrypted with, so nobody in
 * between can take part unnoticed.
 */

/** This window. The same person may have the app open somewhere else as well. */
export const THIS_WINDOW = crypto.randomUUID()

export type Seal = (signal: NewCallSignal) => Promise<string>

export const makeSeal = (chat: InChat, callId: string): Promise<Seal> =>
  withFittingKey(chat, async (version, key) => {
    const { keysId, keys } = chat.me
    const context = callContext(chat.chatId, version, keysId, callId)
    return async (signal) => {
      const content = { ...signal, by: THIS_WINDOW }
      const sealed = await sealMessage(content, key, keys.signing, context)
      return `${version}.${keysId}.${callId}.${sealed}`
    }
  })

const chats = new Map<string, Chat>()

/** The chat as it was a moment ago, or fresh when it does not know this key yet. */
async function findChat(at: Place, chatId: string, version: number, keysId: string) {
  const fits = (chat: Chat | undefined) =>
    chat?.keys.some((key) => key.version === version) &&
    chat.receivers.some((one) => one.keysId === keysId)
  const known = chats.get(chatId)
  if (known && fits(known)) return known
  const { chat } = await callApi(ChatDocument, { at, id: chatId })
  chats.set(chatId, chat)
  return chat
}

export type Heard = { callId: string; from: string; signal: CallSignal }

/** Null for anything that was not said by a person of this chat, or was changed on the way. */
export async function openSignal(
  at: Place,
  me: Me,
  note: { chat: string; from: string; sealed: string }
): Promise<Heard | null> {
  const [versionText, keysId, callId, sealed] = note.sealed.split(".")
  const version = Number(versionText)
  try {
    const chat = await findChat(at, note.chat, version, keysId)
    const key = chat.keys.find((entry) => entry.version === version)
    const sender = chat.receivers.find(
      (one) => one.keysId === keysId && one.userId === note.from
    )
    if (!key || !sender) return null
    const context = callContext(note.chat, version, keysId, callId)
    const content = await openMessage(
      sealed,
      await readyKey(note.chat, key, me),
      sender.signingKey,
      context
    )
    return { callId, from: note.from, signal: callSignalSchema.parse(content) }
  } catch {
    return null
  }
}
