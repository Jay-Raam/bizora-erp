import { beforeAll, describe, expect, it } from "vitest"
import {
  keyContext,
  lockKeys,
  makeChatKey,
  makeKeys,
  makePhrase,
  messageContext,
  openChatKey,
  openMessage,
  proveKnowing,
  readyKeys,
  sealChatKey,
  sealMessage,
  unlockKeys,
  type Bytes,
  type DeviceKeys,
  type LockedKeys,
} from "@/shared/chat/crypto"
import {
  asDatabaseUser,
  clearLimits,
  createOrganisation,
  forgetProof,
  join,
  superuser,
  turnOnMfa,
  type Person,
  type TestOrganisation,
} from "./browser"

const HOME = `query($at: PlaceInput!) { chatHome(at: $at) { isOwner adminKey { id exchangeKey } mine { id salt }
  people { id name ready seenAt } chats { id personId name unread last { id sealed } } } }`
const CHAT = `query($at: PlaceInput!, $id: ID!) { chat(at: $at, id: $id) {
  messages { id version senderId senderKeysId signingKey clientId sealed } version keyFits
  keys { version sealed makerSigningKey } receivers { userId keysId exchangeKey } others { userId deliveredTo readTo } } }`
const SAVE_KEYS = `mutation($at: PlaceInput!, $values: ChatKeysInput!) { saveChatKeys(at: $at, values: $values) }`
const BACKUP = `mutation($at: PlaceInput!, $proof: String!) { openChatBackup(at: $at, proof: $proof) }`
const CHANGE_PIN = `mutation($at: PlaceInput!, $proof: String!, $values: LockedChatKeysInput!) { changeChatPin(at: $at, proof: $proof, values: $values) }`
const START = `mutation($at: PlaceInput!, $personId: ID!) { startChat(at: $at, personId: $personId) }`
const SAVE_KEY = `mutation($at: PlaceInput!, $id: ID!, $values: NewChatKeyInput!) { saveChatKey(at: $at, id: $id, values: $values) }`
const SEND = `mutation($at: PlaceInput!, $id: ID!, $values: NewChatMessageInput!) { sendChatMessage(at: $at, id: $id, values: $values) }`
const DELETE = `mutation($at: PlaceInput!, $id: ID!) { deleteChatMessage(at: $at, id: $id) }`
const READ = `mutation($at: PlaceInput!, $id: ID!, $to: ID!) { markChatRead(at: $at, id: $id, to: $to) }`
const UNREAD = `query($at: PlaceInput!) { chatUnread(at: $at) }`
const ADMIN_KEY = `mutation($at: PlaceInput!, $values: ChatAdminKeyInput!) { saveChatAdminKey(at: $at, values: $values) }`
const ADMIN_KEYS = `query($at: PlaceInput!) { chatAdminKeys(at: $at) { id exchangeKey salt backup } }`
const ALL = `query($at: PlaceInput!) { allChats(at: $at) { id people messages } }`
const OPEN = `mutation($at: PlaceInput!, $id: ID!, $reason: String!) { openChatAsAdmin(at: $at, id: $id, reason: $reason) }`
const OPENED = `query($at: PlaceInput!, $id: ID!) { openedChat(at: $at, id: $id) {
  messages { version senderKeysId signingKey clientId sealed } people { name } keys { version adminKeyId sealed makerSigningKey } } }`

type Message = {
  id: string
  version: number
  senderId: string
  senderKeysId: string
  signingKey: string
  clientId: string
  sealed: string | null
}
type Key = { version: number; sealed: string; makerSigningKey: string }
type Chat = {
  messages: Message[]
  version: number
  keyFits: boolean
  keys: Key[]
  receivers: { userId: string; keysId: string; exchangeKey: string }[]
  others: { userId: string; deliveredTo: string | null; readTo: string | null }[]
}
type Home = {
  adminKey: { id: string; exchangeKey: string } | null
  mine: { id: string; salt: string } | null
  people: { id: string; name: string; ready: boolean; seenAt: string | null }[]
  chats: {
    id: string
    name: string
    unread: number
    last: { id: string; sealed: string }
  }[]
}

let place: TestOrganisation

/** Does what the chat page does on somebody's device. */
class Device {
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
async function readWith(
  key: CryptoKey,
  id: string,
  message: Omit<Message, "id" | "senderId">
) {
  const { version, senderKeysId, clientId, sealed, signingKey } = message
  const context = messageContext(id, version, senderKeysId, clientId)
  return ((await openMessage(sealed!, key, signingKey, context)) as { text: string }).text
}

const phrase = makePhrase()
let adminSecret: Bytes
async function switchOn(owner: Device, withPhrase = phrase) {
  const { publicKeys, secret } = await makeKeys()
  const { salt, backup } = await lockKeys(secret, withPhrase)
  await owner.do(ADMIN_KEY, {
    values: { exchangeKey: publicKeys.exchangeKey, salt, backup },
  })
  return secret
}

let owner: Device
let anu: Device
let bala: Device
let chitra: Device
let chat: string
beforeAll(async () => {
  place = await createOrganisation()
  const device = async (role: string, branch: string, name: string) =>
    new Device(await join(place, role, branch, name), place.at)
  owner = new Device(place.owner, place.at)
  anu = await device("Accountant", "chennai", "Anu")
  bala = await device("Viewer", "madurai", "Bala")
  chitra = await device("Accountant", "chennai", "Chitra")
  adminSecret = await switchOn(owner)
  await Promise.all([
    anu.setPin("48201736"),
    bala.setPin("blue kettle"),
    chitra.setPin("73920518"),
  ])
  chat = await anu.do<string>(START, { personId: bala.person.id })
})

describe("two people", () => {
  it("read each other, also across branches, and the ticks move on", async () => {
    await anu.say(chat, "Vanakkam Bala")
    await anu.say(chat, "The new rate is ₹1,250")
    const [last] = (await anu.chat(chat)).messages
    expect((await anu.chat(chat)).others[0]).toMatchObject({
      deliveredTo: null,
      readTo: null,
    })

    expect(await bala.do(UNREAD)).toBe(2)
    expect((await anu.chat(chat)).others[0]).toMatchObject({
      deliveredTo: last.id,
      readTo: null,
    })
    const [entry] = (await bala.home()).chats
    expect(entry).toMatchObject({ id: chat, name: "Anu", unread: 2 })
    expect(await bala.read(chat)).toEqual(["Vanakkam Bala", "The new rate is ₹1,250"])
    await bala.do(READ, { id: chat, to: last.id })
    expect(await bala.do(UNREAD)).toBe(0)
    expect((await anu.chat(chat)).others[0].readTo).toBe(last.id)

    await bala.say(chat, "Seri")
    expect(await anu.read(chat)).toEqual([
      "Vanakkam Bala",
      "The new rate is ₹1,250",
      "Seri",
    ])
    // Whoever starts it, two people have one chat.
    expect(await bala.do(START, { personId: anu.person.id })).toBe(chat)
    const { people } = await anu.home()
    expect(people.find(({ name }) => name === "Bala")).toMatchObject({ ready: true })
    expect(people.find(({ name }) => name === "Bala")?.seenAt).not.toBeNull()
    expect(people.find(({ name }) => name === "Olive Owner")).toMatchObject({
      ready: false,
    })
  })

  it("get a message once, even when it was sent twice", async () => {
    const values = await anu.seal(chat, "Only once")
    await anu.do(SEND, { id: chat, values })
    await anu.do(SEND, { id: chat, values })
    expect((await bala.read(chat)).filter((text) => text === "Only once")).toHaveLength(1)
  })

  it("can take back their own messages, and nobody else's", async () => {
    await anu.say(chat, "A mistake")
    const [message] = (await anu.chat(chat)).messages
    expect(await bala.codeOf(DELETE, { id: message.id })).toBe("NOT_FOUND")
    await anu.do(DELETE, { id: message.id })
    expect((await bala.chat(chat)).messages[0].sealed).toBeNull()
  })
})

describe("nobody else", () => {
  it("in the team finds the chat, writes in it or gives themselves a key", async () => {
    const [message] = (await anu.chat(chat)).messages
    const values = await anu.seal(chat, "x")
    expect(await chitra.codeOf(CHAT, { id: chat })).toBe("NOT_FOUND")
    expect(await chitra.codeOf(SEND, { id: chat, values })).toBe("NOT_FOUND")
    expect(await chitra.codeOf(READ, { id: chat, to: message.id })).toBe("NOT_FOUND")
    expect(await chitra.codeOf(DELETE, { id: message.id })).toBe("NOT_FOUND")
    expect((await chitra.home()).chats).toEqual([])
    const key = await anu.newKey(chat, await anu.chat(chat))
    expect(await chitra.codeOf(SAVE_KEY, { id: chat, values: key })).toBe("NOT_FOUND")
    // Nor may a member seal a new key for somebody who is not in the chat.
    const withChitra = [
      ...key.copies,
      { keysId: chitra.keysId, sealed: key.copies[0].sealed },
    ]
    expect(
      await anu.codeOf(SAVE_KEY, { id: chat, values: { ...key, copies: withChitra } })
    ).toBe("CONFLICT")
  })

  it("of another company reaches it", async () => {
    const other = await createOrganisation()
    const outsider = new Device(other.owner, other.at)
    await switchOn(outsider, makePhrase())
    await outsider.setPin("60718253")
    expect(await outsider.codeOf(CHAT, { id: chat })).toBe("NOT_FOUND")
    expect(
      await outsider.codeOf(OPEN, { id: chat, reason: "Only looking around" })
    ).toBeDefined()
    expect(await outsider.codeOf(START, { personId: anu.person.id })).toBe("NOT_FOUND")
    expect(await outsider.do(ALL)).toEqual([])
  })

  it("sees more in the database itself, even with a query of their own", async () => {
    const seen = (user: string, table: string) =>
      asDatabaseUser(process.env.DATABASE_URL!, async (client) => {
        await client.query("begin")
        const { rows } = await client.query("select id from organisations where false")
        await client.query(
          `select set_config('app.user_id', $1, true), set_config('app.branch_ids', 'all', true),
            set_config('app.org_id', $2, true)`,
          [user, await orgId()]
        )
        const count = (await client.query(`select 1 from ${table}`)).rowCount
        await client.query("rollback")
        return rows.length + count!
      })
    for (const table of [
      "chats",
      "chat_members",
      "chat_keys",
      "chat_key_copies",
      "chat_messages",
    ]) {
      expect(await seen(anu.person.id, table), table).toBeGreaterThan(0)
      expect(await seen(chitra.person.id, table), table).toBe(0)
      expect(await seen(owner.person.id, table), table).toBe(0)
    }
    expect(await seen(anu.person.id, "chat_backups")).toBe(1)
  })

  it("learns anything from a stolen copy of the database", async () => {
    await superuser(async (client) => {
      const tables = [
        "chat_messages",
        "chat_keys",
        "chat_key_copies",
        "chat_backups",
        "chat_admin_keys",
      ]
      for (const table of tables) {
        const { rows } = await client.query(
          `select to_jsonb(t)::text as row from ${table} t`
        )
        expect(rows.length, table).toBeGreaterThan(0)
        for (const { row } of rows) {
          for (const [, text] of row.matchAll(/": "([A-Za-z0-9+/=]{60,})"/g)) {
            const plain = Buffer.from(text, "base64").toString("utf8")
            expect(plain).not.toMatch(/Vanakkam|1,250|exchange/)
          }
          expect(row).not.toMatch(/Vanakkam|1,250|48201736/)
        }
        // Not even the proof of the PIN, which would allow guessing it at leisure.
        if (table === "chat_backups")
          expect(rows.some(({ row }) => row.includes(anu.locked.proof))).toBe(false)
      }
    })
  })
})

const orgId = async () => {
  let id = ""
  await superuser(async (client) => {
    const { rows } = await client.query("select id from organisations where slug = $1", [
      place.slug,
    ])
    id = rows[0].id
  })
  return id
}

describe("the chat PIN", () => {
  it("brings the messages to a new device, and is not open to guessing", async () => {
    const { salt } = (await anu.home()).mine!
    const proof = await proveKnowing("48201736", salt)
    const backup = await anu.do<string>(BACKUP, { proof })
    const phone = new Device(anu.person, place.at)
    Object.assign(phone, { keysId: anu.keysId, exchangeKey: anu.exchangeKey })
    phone.keys = await readyKeys(await unlockKeys({ salt, backup }, "48201736"))
    expect(await phone.read(chat)).toContain("Vanakkam Bala")

    const wrong = await proveKnowing("48201737", salt)
    expect(await anu.codeOf(BACKUP, { proof: wrong })).toBe("INVALID")
    for (let count = 0; count < 8; count++) await anu.codeOf(BACKUP, { proof: wrong })
    expect(await anu.codeOf(BACKUP, { proof })).toBe("TOO_MANY_REQUESTS")
    await clearLimits()
  })

  it("can be changed by somebody who knows the old one", async () => {
    const { salt } = (await chitra.home()).mine!
    const oldProof = await proveKnowing("73920518", salt)
    const backup = await chitra.do<string>(BACKUP, { proof: oldProof })
    const secret = await unlockKeys({ salt, backup }, "73920518")
    const values = await lockKeys(secret, "green umbrella")
    const wrong = await proveKnowing("73920519", salt)
    expect(await chitra.codeOf(CHANGE_PIN, { proof: wrong, values })).toBe("INVALID")
    await chitra.do(CHANGE_PIN, { proof: oldProof, values })
    expect(await chitra.codeOf(BACKUP, { proof: oldProof })).toBe("INVALID")
    expect(await chitra.do(BACKUP, { proof: values.proof })).toBe(values.backup)
  })

  it("when forgotten gives a new start: old messages stay closed, new ones work", async () => {
    await forgetProof(bala.person)
    await expect(bala.setPin("silver spoon")).rejects.toThrow(/PROOF_REQUIRED/)
    await bala.do(`mutation($answer: String!) { proveIdentity(answer: $answer) }`, {
      answer: "correct horse battery",
    })
    await bala.setPin("silver spoon")
    expect((await bala.read(chat)).every((text) => text === null)).toBe(true)
    // The device of Anu notices, and makes a new key before the next message.
    expect((await anu.chat(chat)).keyFits).toBe(false)
    const { version } = await anu.chat(chat)
    const old = { clientId: crypto.randomUUID(), version, sealed: "A".repeat(200) }
    expect(await anu.codeOf(SEND, { id: chat, values: old })).toBe("CONFLICT")
    await anu.say(chat, "Welcome back")
    expect((await bala.read(chat)).at(-1)).toBe("Welcome back")
    expect(await anu.read(chat)).toContain("Vanakkam Bala")
  })
})

describe("the super admin", () => {
  it("is the owner, needs an authenticator app and a reason, and leaves a trace", async () => {
    const reason = "Complaint about a wrong rate, 31 December"
    for (const query of [ALL, ADMIN_KEYS])
      expect(await anu.codeOf(query)).toBe("NOT_ALLOWED")
    expect(await anu.codeOf(OPEN, { id: chat, reason })).toBe("NOT_ALLOWED")
    expect(await anu.codeOf(OPENED, { id: chat })).toBe("NOT_ALLOWED")

    const list = await owner.do<{ id: string; people: string[] }[]>(ALL)
    expect(list).toMatchObject([{ id: chat, people: ["Anu", "Bala"] }])
    expect(await owner.codeOf(OPENED, { id: chat })).toBe("NOT_ALLOWED")
    // Without the app on the phone it stays closed.
    expect(await owner.codeOf(OPEN, { id: chat, reason })).toBe("NOT_ALLOWED")
    await turnOnMfa(owner.person)
    expect(await owner.codeOf(OPEN, { id: chat, reason: "because" })).toBe("INVALID")
    await owner.do(OPEN, { id: chat, reason })

    const opened = await owner.do<{
      messages: Message[]
      keys: (Key & { adminKeyId: string })[]
    }>(OPENED, { id: chat })
    const [adminKey] =
      await owner.do<{ id: string; exchangeKey: string; salt: string; backup: string }[]>(
        ADMIN_KEYS
      )
    await expect(unlockKeys(adminKey, makePhrase())).rejects.toThrow()
    const secret = await unlockKeys(adminKey, phrase)
    expect(secret).toEqual(adminSecret)
    const mine = {
      exchange: (await readyKeys(secret)).exchange,
      exchangeKey: adminKey.exchangeKey,
    }
    const texts = await Promise.all(
      opened.messages.map(async (message) => {
        if (!message.sealed) return null
        const key = opened.keys.find(({ version }) => version === message.version)!
        const context = keyContext(chat, key.version, key.adminKeyId)
        return readWith(
          await openChatKey(key.sealed, mine, key.makerSigningKey, context),
          chat,
          message
        )
      })
    )
    expect(texts).toContain("The new rate is ₹1,250")
    expect(texts).toContain("Welcome back")

    await superuser(async (client) => {
      const { rows } = await client.query(
        `select actor_name, entity_label, changes from audit_log where action = 'chat.opened'
          and entity_id = $1`,
        [chat]
      )
      expect(rows).toMatchObject([
        {
          actor_name: "Olive Owner",
          entity_label: "Anu, Bala",
          changes: [{ after: reason }],
        },
      ])
      // Half an hour later it is closed again.
      await client.query("alter table chat_openings disable trigger user")
      await client.query(
        "update chat_openings set opened_at = now() - interval '31 minutes'"
      )
      await client.query("alter table chat_openings enable trigger user")
    })
    expect(await owner.codeOf(OPENED, { id: chat })).toBe("NOT_ALLOWED")
  })

  it("who makes a new key also makes the chats take a new one", async () => {
    expect(
      await anu.codeOf(ADMIN_KEY, {
        values: {
          exchangeKey: "A".repeat(88),
          salt: "A".repeat(24),
          backup: "A".repeat(200),
        },
      })
    ).toBe("NOT_ALLOWED")
    expect((await anu.chat(chat)).keyFits).toBe(true)
    await switchOn(owner, makePhrase())
    expect((await anu.chat(chat)).keyFits).toBe(false)
    await anu.say(chat, "With the new key")
    expect((await bala.read(chat)).at(-1)).toBe("With the new key")
    expect(await owner.do<unknown[]>(ADMIN_KEYS)).toHaveLength(2)
  })
})
