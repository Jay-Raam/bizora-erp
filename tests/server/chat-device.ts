import {
  adminContext,
  keyContext,
  lockKeys,
  makeChatKey,
  makeDeviceKey,
  makeKeys,
  messageContext,
  openChatKey,
  openMessage,
  openSealed,
  proveKnowing,
  readyKeys,
  sealFor,
  sealMessage,
  setContext,
  unlockKeys,
  type Bytes,
  type DeviceKey,
  type DeviceKeys,
  type Receiver,
} from "@/shared/chat/crypto"
import type { Person } from "./browser"

/** Does in tests what the chat page does on somebody's device. */

export const HOME = `query($at: PlaceInput!) { chatHome(at: $at) { isOwner adminKey { id exchangeKey isReady } mine { id } pin { salt locksAll }
  people { id name ready seenAt about photo job department branch } me { id about photo } hasCommunity statuses { chatId personId posts unseen } chats { id kind personId name isNew pinned muted locked unread last { id sealed note { kind } } } } }`
export const CHAT = `query($at: PlaceInput!, $id: ID!) { chat(at: $at, id: $id) {
  messages { id note { kind person name } version senderId senderKeysId signingKey clientId sealed editedAt } version keyFits myKeysId
  keys { version keysId sealed makerSigningKey } receivers { userId keysId exchangeKey signingKey } members { userId isAdmin deliveredTo readTo } reactions { messageId userId keysId version sealed signingKey } iAmAdmin mayWrite } }`
export const KEYS = `query($at: PlaceInput!, $known: [ID!]!) { chatKeys(at: $at, known: $known) { deviceId needsAdminKey sets { id exchangeKey signingKey isNow sealed } devices { id exchangeKey name isPin keysIds } } }`
export const START_DEVICE = `mutation($at: PlaceInput!, $values: NewChatDeviceInput!) { startChatDevice(at: $at, values: $values) }`
export const SHARE = `mutation($at: PlaceInput!, $deviceId: ID!, $copies: [ChatKeyCopyInput!]!) { shareChatKeys(at: $at, deviceId: $deviceId, copies: $copies) }`
export const SET_PIN = `mutation($at: PlaceInput!, $values: NewChatPinInput!) { setChatPin(at: $at, values: $values) }`
export const REMOVE_PIN = `mutation($at: PlaceInput!) { removeChatPin(at: $at) }`
export const CHECK_PIN = `mutation($at: PlaceInput!, $proof: String!) { checkChatPin(at: $at, proof: $proof) }`
export const OPEN_PIN = `mutation($at: PlaceInput!, $proof: String!) { openChatPin(at: $at, proof: $proof) { deviceId exchangeKey backup copies { keysId sealed } } }`
export const LOCK_ALL = `mutation($at: PlaceInput!, $on: Boolean!) { lockWholeChat(at: $at, on: $on) }`
export const ARRANGE = `mutation($at: PlaceInput!, $id: ID!, $locked: Boolean!) { arrangeChat(at: $at, id: $id, pinned: false, muted: false, locked: $locked) }`
export const SWITCH_ON = `mutation($at: PlaceInput!, $values: ChatAdminKeyInput!) { switchChatOn(at: $at, values: $values) }`
export const START = `mutation($at: PlaceInput!, $personId: ID!) { startChat(at: $at, personId: $personId) }`
export const SAVE_KEY = `mutation($at: PlaceInput!, $id: ID!, $values: NewChatKeyInput!) { saveChatKey(at: $at, id: $id, values: $values) }`
export const SEND = `mutation($at: PlaceInput!, $id: ID!, $values: NewChatMessageInput!) { sendChatMessage(at: $at, id: $id, values: $values) }`
export const DELETE = `mutation($at: PlaceInput!, $id: ID!) { deleteChatMessage(at: $at, id: $id) }`
export const READ = `mutation($at: PlaceInput!, $id: ID!, $to: ID!) { markChatRead(at: $at, id: $id, to: $to) }`
export const UNREAD = `query($at: PlaceInput!) { chatUnread(at: $at) }`
export const ADMIN_KEY = `mutation($at: PlaceInput!, $values: ChatAdminKeyInput!) { saveChatAdminKey(at: $at, values: $values) }`
export const ADMIN_KEYS = `query($at: PlaceInput!) { chatAdminKeys(at: $at) { id exchangeKey ownerKeysId sealed } }`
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
export type Key = {
  version: number
  keysId: string
  sealed: string
  makerSigningKey: string
}
export type Chat = {
  messages: Message[]
  version: number
  keyFits: boolean
  myKeysId: string | null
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
  adminKey: { id: string; exchangeKey: string; isReady: boolean } | null
  mine: { id: string } | null
  pin: { salt: string; locksAll: boolean } | null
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
    locked: boolean
    name: string
    unread: number
    last: { id: string; sealed: string }
  }[]
}

type KeySet = {
  id: string
  exchangeKey: string
  signingKey: string
  isNow: boolean
  sealed: string | null
}
export type MyKeys = {
  deviceId: string | null
  needsAdminKey: boolean
  sets: KeySet[]
  devices: {
    id: string
    exchangeKey: string
    name: string
    isPin: boolean
    keysIds: string[]
  }[]
}

export class Device {
  keysId = ""
  exchangeKey = ""
  keys!: DeviceKeys
  device: DeviceKey | null = null
  sets = new Map<string, Receiver>()
  constructor(
    readonly person: Person,
    readonly at: object
  ) {}
  do = <Value>(query: string, variables: object = {}) =>
    this.person.browser.do<Value>(query, { at: this.at, ...variables })
  codeOf = async (query: string, variables: object = {}) =>
    (await this.person.browser.send(query, { at: this.at, ...variables })).error?.code

  state = () => this.do<MyKeys>(KEYS, { known: this.device ? [this.device.id] : [] })
  /** What a browser does by itself the first time. */
  async start() {
    const { devices } = await this.state()
    this.device = await makeDeviceKey()
    await this.do(START_DEVICE, { values: await this.newDevice(this.device, devices) })
    await this.load()
  }
  async newDevice(device: DeviceKey, others: { id: string; exchangeKey: string }[]) {
    const { publicKeys, secret } = await makeKeys()
    const { signing } = await readyKeys(secret)
    const copies = await Promise.all(
      [...others, device].map(async ({ id, exchangeKey }) => ({
        deviceId: id,
        sealed: await sealFor(
          secret,
          exchangeKey,
          signing,
          setContext(publicKeys.exchangeKey, id)
        ),
      }))
    )
    return { deviceId: device.id, deviceKey: device.exchangeKey, ...publicKeys, copies }
  }
  /** The secrets that this device has, by the keys they belong to. */
  async secrets() {
    const device = this.device!
    const { sets } = await this.state()
    const opened = await Promise.all(
      sets.map(async (set) =>
        set.sealed
          ? [
              {
                set,
                secret: await openSealed(
                  set.sealed,
                  device,
                  set.signingKey,
                  setContext(set.exchangeKey, device.id)
                ),
              },
            ]
          : []
      )
    )
    return opened.flat()
  }
  async load() {
    this.sets.clear()
    for (const { set, secret } of await this.secrets()) {
      const keys = await readyKeys(secret)
      this.sets.set(set.id, { exchange: keys.exchange, exchangeKey: set.exchangeKey })
      if (set.isNow)
        Object.assign(this, { keys, keysId: set.id, exchangeKey: set.exchangeKey })
    }
  }
  async copiesFor(target: { id: string; exchangeKey: string }) {
    return sealAll(await this.secrets(), target)
  }
  async setPin(pin: string) {
    const { publicKeys, secret } = await makeKeys()
    const target = { id: crypto.randomUUID(), exchangeKey: publicKeys.exchangeKey }
    const locked = await lockKeys(secret, pin)
    await this.do(SET_PIN, {
      values: {
        deviceId: target.id,
        deviceKey: target.exchangeKey,
        ...locked,
        copies: await this.copiesFor(target),
      },
    })
    return locked
  }
  async proofOf(pin: string) {
    return proveKnowing(pin, (await this.home()).pin!.salt)
  }
  /** Gets the older keys with the PIN. */
  async bringBack(pin: string) {
    const { salt } = (await this.home()).pin!
    const proof = await proveKnowing(pin, salt)
    const { deviceId, exchangeKey, backup, copies } = await this.do<{
      deviceId: string
      exchangeKey: string
      backup: string
      copies: { keysId: string; sealed: string }[]
    }>(OPEN_PIN, { proof })
    const { exchange } = await readyKeys(await unlockKeys({ salt, backup }, pin))
    const { sets } = await this.state()
    const opened = await Promise.all(
      copies.map(async ({ keysId, sealed }) => {
        const set = sets.find(({ id }) => id === keysId)!
        const context = setContext(set.exchangeKey, deviceId)
        const receiver = { exchange, exchangeKey }
        return {
          set,
          secret: await openSealed(sealed, receiver, set.signingKey, context),
        }
      })
    )
    const device = this.device!
    await this.do(SHARE, { deviceId: device.id, copies: await sealAll(opened, device) })
    await this.load()
  }
  chat = (id: string) => this.do<Chat>(CHAT, { id })
  home = () => this.do<Home>(HOME)
  async newKey(id: string, chat: Chat) {
    const chatKey = makeChatKey()
    const version = chat.version + 1
    const adminKey = (await this.home()).adminKey!
    const seal = (exchangeKey: string, receiver: string) =>
      sealFor(chatKey, exchangeKey, this.keys.signing, keyContext(id, version, receiver))
    return {
      keysId: this.keysId,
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
  openKey = ({ version, keysId, sealed, makerSigningKey }: Key, id: string) =>
    openChatKey(
      sealed,
      this.sets.get(keysId)!,
      makerSigningKey,
      keyContext(id, version, keysId)
    )
  async seal(id: string, text: string) {
    let chat = await this.chat(id)
    if (chat.myKeysId !== this.keysId) await this.load()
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
    return { keysId: this.keysId, clientId, version: chat.version, sealed }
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
        if (!key || !message.sealed || !this.sets.has(key.keysId)) return null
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

const sealAll = (
  secrets: {
    set: { id: string; exchangeKey: string }
    secret: Bytes
  }[],
  target: { id: string; exchangeKey: string }
) =>
  Promise.all(
    secrets.map(async ({ set, secret }) => ({
      keysId: set.id,
      sealed: await sealFor(
        secret,
        target.exchangeKey,
        (await readyKeys(secret)).signing,
        setContext(set.exchangeKey, target.id)
      ),
    }))
  )

/** The values for a new key of the super admin. */
export async function newAdminKey(owner: Device) {
  const { publicKeys, secret } = await makeKeys()
  const { exchangeKey } = publicKeys
  const context = adminContext(exchangeKey, owner.keysId)
  return {
    exchangeKey,
    ownerKeysId: owner.keysId,
    sealed: await sealFor(secret, owner.exchangeKey, owner.keys.signing, context),
  }
}

/** What happens by itself as soon as the owner opens the app. */
export async function switchOn(owner: Device) {
  if (!owner.device) await owner.start()
  await owner.do(SWITCH_ON, { values: await newAdminKey(owner) })
}
