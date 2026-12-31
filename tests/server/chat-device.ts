import {
  keyContext,
  lockKeys,
  makeChatKey,
  makeKeys,
  messageContext,
  openChatKey,
  openMessage,
  readyKeys,
  sealChatKey,
  sealMessage,
  type DeviceKeys,
  type LockedKeys,
} from "@/shared/chat/crypto"
import type { Person } from "./browser"

/** Does in tests what the chat page does on somebody's device. */

export const HOME = `query($at: PlaceInput!) { chatHome(at: $at) { isOwner adminKey { id exchangeKey } mine { id salt }
  people { id name ready seenAt about photo job department branch } me { id about photo } hasCommunity statuses { chatId personId posts unseen } chats { id kind personId name isNew pinned muted unread last { id sealed note { kind } } } } }`
export const CHAT = `query($at: PlaceInput!, $id: ID!) { chat(at: $at, id: $id) {
  messages { id note { kind person name } version senderId senderKeysId signingKey clientId sealed editedAt } version keyFits
  keys { version sealed makerSigningKey } receivers { userId keysId exchangeKey signingKey } members { userId isAdmin deliveredTo readTo } reactions { messageId userId keysId version sealed signingKey } iAmAdmin mayWrite } }`
export const SAVE_KEYS = `mutation($at: PlaceInput!, $values: ChatKeysInput!) { saveChatKeys(at: $at, values: $values) }`
export const BACKUP = `mutation($at: PlaceInput!, $proof: String!) { openChatBackup(at: $at, proof: $proof) }`
export const CHANGE_PIN = `mutation($at: PlaceInput!, $proof: String!, $values: LockedChatKeysInput!) { changeChatPin(at: $at, proof: $proof, values: $values) }`
export const START = `mutation($at: PlaceInput!, $personId: ID!) { startChat(at: $at, personId: $personId) }`
export const SAVE_KEY = `mutation($at: PlaceInput!, $id: ID!, $values: NewChatKeyInput!) { saveChatKey(at: $at, id: $id, values: $values) }`
export const SEND = `mutation($at: PlaceInput!, $id: ID!, $values: NewChatMessageInput!) { sendChatMessage(at: $at, id: $id, values: $values) }`
export const DELETE = `mutation($at: PlaceInput!, $id: ID!) { deleteChatMessage(at: $at, id: $id) }`
export const READ = `mutation($at: PlaceInput!, $id: ID!, $to: ID!) { markChatRead(at: $at, id: $id, to: $to) }`
export const UNREAD = `query($at: PlaceInput!) { chatUnread(at: $at) }`
export const ADMIN_KEY = `mutation($at: PlaceInput!, $values: ChatAdminKeyInput!) { saveChatAdminKey(at: $at, values: $values) }`
export const ADMIN_KEYS = `query($at: PlaceInput!) { chatAdminKeys(at: $at) { id exchangeKey salt backup } }`
export const ALL = `query($at: PlaceInput!) { allChats(at: $at) { id people messages } }`
export const OPEN = `mutation($at: PlaceInput!, $id: ID!, $reason: String!) { openChatAsAdmin(at: $at, id: $id, reason: $reason) }`
export const OPENED = `query($at: PlaceInput!, $id: ID!) { openedChat(at: $at, id: $id) {
  messages { version senderKeysId signingKey clientId sealed } people { name } keys { version adminKeyId sealed makerSigningKey } } }`

export type Message = {
  id: string
  note: { kind: string; person: string | null; name: string | null } | null
  version: number
  senderId: string
  senderKeysId: string
  signingKey: string
  clientId: string
  sealed: string | null
  editedAt: string | null
}
export type Key = { version: number; sealed: string; makerSigningKey: string }
export type Chat = {
  messages: Message[]
  version: number
  keyFits: boolean
  keys: Key[]
  receivers: { userId: string; keysId: string; exchangeKey: string; signingKey: string }[]
  members: {
    userId: string
    isAdmin: boolean
    deliveredTo: string | null
    readTo: string | null
  }[]
  reactions: {
    messageId: string
    userId: string
    keysId: string
    version: number
    sealed: string
    signingKey: string
  }[]
  iAmAdmin: boolean
  mayWrite: boolean
}
export type Home = {
  hasCommunity: boolean
  statuses: { chatId: string; personId: string; posts: number; unseen: number }[]
  adminKey: { id: string; exchangeKey: string } | null
  mine: { id: string; salt: string } | null
  people: {
    id: string
    name: string
    ready: boolean
    seenAt: string | null
    about: string
    photo: string | null
  }[]
  chats: {
    id: string
    kind: string
    personId: string | null
    isNew: boolean
    pinned: boolean
    muted: boolean
    name: string
    unread: number
    last: { id: string; sealed: string }
  }[]
}

export class Device {
  keysId = ""
  exchangeKey = ""
  locked!: LockedKeys
  keys!: DeviceKeys
  constructor(
    readonly person: Person,
    readonly at: object
  ) {}
  do = <Value>(query: string, variables: object = {}) =>
    this.person.browser.do<Value>(query, { at: this.at, ...variables })
  codeOf = async (query: string, variables: object = {}) =>
    (await this.person.browser.send(query, { at: this.at, ...variables })).error?.code

  async setPin(pin: string) {
    const { publicKeys, secret } = await makeKeys()
    this.locked = await lockKeys(secret, pin)
    this.keysId = await this.do<string>(SAVE_KEYS, {
      values: { ...publicKeys, ...this.locked },
    })
    this.exchangeKey = publicKeys.exchangeKey
    this.keys = await readyKeys(secret)
  }
  chat = (id: string) => this.do<Chat>(CHAT, { id })
  home = () => this.do<Home>(HOME)
  async newKey(id: string, chat: Chat) {
    const chatKey = makeChatKey()
    const version = chat.version + 1
    const adminKey = (await this.home()).adminKey!
    const seal = (exchangeKey: string, receiver: string) =>
      sealChatKey(
        chatKey,
        exchangeKey,
        this.keys.signing,
        keyContext(id, version, receiver)
      )
    return {
      version,
      copies: await Promise.all(
        chat.receivers.map(async ({ keysId, exchangeKey }) => ({
          keysId,
          sealed: await seal(exchangeKey, keysId),
        }))
      ),
      adminKeyId: adminKey.id,
      adminSealed: await seal(adminKey.exchangeKey, adminKey.id),
    }
  }
  openKey = ({ version, sealed, makerSigningKey }: Key, id: string) =>
    openChatKey(
      sealed,
      { exchange: this.keys.exchange, exchangeKey: this.exchangeKey },
      makerSigningKey,
      keyContext(id, version, this.keysId)
    )
  async seal(id: string, text: string) {
    let chat = await this.chat(id)
    if (!chat.keyFits) {
      await this.do(SAVE_KEY, { id, values: await this.newKey(id, chat) })
      chat = await this.chat(id)
    }
    const key = await this.openKey(
      chat.keys.find((k) => k.version === chat.version)!,
      id
    )
    const clientId = crypto.randomUUID()
    const context = messageContext(id, chat.version, this.keysId, clientId)
    const sealed = await sealMessage({ text }, key, this.keys.signing, context)
    return { clientId, version: chat.version, sealed }
  }
  async say(id: string, text: string) {
    await this.do(SEND, { id, values: await this.seal(id, text) })
  }
  /** What the person reads. Null is a message without a key for them. */
  async read(id: string): Promise<(string | null)[]> {
    const { messages, keys } = await this.chat(id)
    return Promise.all(
      messages.toReversed().map(async (message) => {
        const key = keys.find((entry) => entry.version === message.version)
        if (!key || !message.sealed) return null
        return readWith(await this.openKey(key, id), id, message)
      })
    )
  }
}
export async function readWith(
  key: CryptoKey,
  id: string,
  message: Pick<
    Message,
    "version" | "senderKeysId" | "clientId" | "sealed" | "signingKey"
  >
) {
  const { version, senderKeysId, clientId, sealed, signingKey } = message
  const context = messageContext(id, version, senderKeysId, clientId)
  return ((await openMessage(sealed!, key, signingKey, context)) as { text: string }).text
}

export async function switchOn(owner: Device, withPhrase: string) {
  const { publicKeys, secret } = await makeKeys()
  const { salt, backup } = await lockKeys(secret, withPhrase)
  await owner.do(ADMIN_KEY, {
    values: { exchangeKey: publicKeys.exchangeKey, salt, backup },
  })
  return secret
}
