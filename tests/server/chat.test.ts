import { beforeAll, describe, expect, it } from "vitest"
import {
  adminContext,
  keyContext,
  makeDeviceKey,
  openChatKey,
  openSealed,
  readyKeys,
} from "@/shared/chat/crypto"
import {
  CHAT,
  ARRANGE,
  CHECK_PIN,
  LOCK_ALL,
  OPEN_PIN,
  REMOVE_PIN,
  SHARE,
  START_DEVICE,
  SWITCH_ON,
  START,
  SAVE_KEY,
  SEND,
  DELETE,
  READ,
  UNREAD,
  ADMIN_KEY,
  ADMIN_KEYS,
  ALL,
  OPEN,
  OPENED,
  Device,
  newAdminKey,
  readWith,
  switchOn,
  type Key,
  type Message,
} from "./chat-device"
import {
  asDatabaseUser,
  clearLimits,
  createOrganisation,
  forgetProof,
  join,
  superuser,
  turnOnMfa,
  type TestOrganisation,
} from "./browser"

let place: TestOrganisation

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
  await switchOn(owner)
  await Promise.all([anu.start(), bala.start(), chitra.start()])
  chat = await anu.do<string>(START, { personId: bala.person.id })
})

const progressOf = async ({ person }: Device) =>
  (await anu.chat(chat)).members.find(({ userId }) => userId === person.id)!

describe("two people", () => {
  it("read each other, also across branches, and the ticks move on", async () => {
    await anu.say(chat, "Vanakkam Bala")
    await anu.say(chat, "The new rate is ₹1,250")
    const [last] = (await anu.chat(chat)).messages
    expect(await progressOf(bala)).toMatchObject({
      deliveredTo: null,
      readTo: null,
    })

    expect(await bala.do(UNREAD)).toBe(2)
    expect(await progressOf(bala)).toMatchObject({
      deliveredTo: last.id,
      readTo: null,
    })
    const [entry] = (await bala.home()).chats
    expect(entry).toMatchObject({ id: chat, name: "Anu", unread: 2 })
    expect(await bala.read(chat)).toEqual(["Vanakkam Bala", "The new rate is ₹1,250"])
    await bala.do(READ, { id: chat, to: last.id })
    expect(await bala.do(UNREAD)).toBe(0)
    expect((await progressOf(bala)).readTo).toBe(last.id)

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
      ready: true,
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
    await switchOn(outsider)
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
    for (const table of ["chat_devices", "chat_device_keys"])
      expect(await seen(anu.person.id, table), table).toBe(1)
    expect(await seen(anu.person.id, "chat_pins")).toBe(0)
  })

  it("learns anything from a stolen copy of the database", async () => {
    const { proof } = await chitra.setPin("48201736")
    await superuser(async (client) => {
      const tables = [
        "chat_messages",
        "chat_keys",
        "chat_key_copies",
        "chat_device_keys",
        "chat_pins",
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
        if (table === "chat_pins")
          expect(rows.some(({ row }) => row.includes(proof))).toBe(false)
      }
      // Whatever mistake there may be one day: a readable text is refused.
      await expect(
        client.query("update chat_messages set sealed = $1 where sealed is not null", [
          "Vanakkam Bala, this is long enough to be a message that somebody could read, and it is not sealed.",
        ])
      ).rejects.toThrow(/chat_messages_sealed/)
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

describe("a second device", () => {
  let phone: Device
  it("chats at once without a question, and the first one goes on", async () => {
    phone = new Device(bala.person, place.at)
    await phone.start()
    // The other person seals for the new keys, which both devices have.
    expect((await anu.chat(chat)).keyFits).toBe(false)
    await anu.say(chat, "On both devices")
    await bala.load()
    for (const one of [phone, bala])
      expect((await one.read(chat)).at(-1)).toBe("On both devices")
    await bala.say(chat, "From the computer")
    await phone.say(chat, "From the phone")
    expect((await anu.read(chat)).slice(-2)).toEqual([
      "From the computer",
      "From the phone",
    ])
  })

  it("shows older messages only after the first one shared its keys", async () => {
    expect(await phone.read(chat)).not.toContain("Vanakkam Bala")
    const { devices } = await bala.state()
    const target = devices.find(({ id }) => id === phone.device!.id)!
    const copies = await bala.copiesFor(target)
    // Nobody else can put keys there, or learn that the device exists.
    expect(await chitra.codeOf(SHARE, { deviceId: target.id, copies })).toBe("NOT_FOUND")
    expect((await chitra.state()).devices).toHaveLength(2)
    await bala.do(SHARE, { deviceId: target.id, copies })
    await phone.load()
    expect(await phone.read(chat)).toContain("Vanakkam Bala")
  })

  it("is refused when it forgets another one, or signs with old keys", async () => {
    const values = await bala.newDevice(await makeDeviceKey(), [])
    expect(await bala.codeOf(START_DEVICE, { values })).toBe("CONFLICT")
    const old = await bala.seal(chat, "With old keys")
    const third = new Device(bala.person, place.at)
    await third.start()
    expect(await bala.codeOf(SEND, { id: chat, values: old })).toBe("CONFLICT")
    await bala.load()
    await bala.say(chat, "With the new ones")
    expect((await third.read(chat)).at(-1)).toBe("With the new ones")
  })

  it("is the last of eight that are kept", async () => {
    const { person } = await (async () => chitra)()
    for (let count = 0; count < 9; count++) await new Device(person, place.at).start()
    const { devices, deviceId } = await chitra.state()
    expect(devices.filter(({ isPin }) => !isPin)).toHaveLength(8)
    expect(devices.filter(({ isPin }) => isPin)).toHaveLength(1)
    // The one not used for longest starts again, as if it were new.
    expect(deviceId).toBeNull()
    await chitra.start()
    expect((await chitra.state()).deviceId).toBe(chitra.device!.id)
    await clearLimits()
  })
})

describe("the chat PIN", () => {
  it("brings old messages to a new device, and is not open to guessing", async () => {
    await forgetProof(anu.person)
    await expect(anu.setPin("48201736")).rejects.toThrow(/PROOF_REQUIRED/)
    await anu.do(`mutation($answer: String!) { proveIdentity(answer: $answer) }`, {
      answer: "correct horse battery",
    })
    await anu.setPin("48201736")
    const phone = new Device(anu.person, place.at)
    await phone.start()
    expect(await phone.read(chat)).not.toContain("Vanakkam Bala")
    await phone.bringBack("48201736")
    expect(await phone.read(chat)).toContain("Vanakkam Bala")

    // Right ones never use up the tries.
    const proof = await anu.proofOf("48201736")
    for (let count = 0; count < 12; count++) await anu.do(CHECK_PIN, { proof })
    const wrong = await anu.proofOf("48201737")
    for (let count = 0; count < 10; count++)
      expect(await anu.codeOf(CHECK_PIN, { proof: wrong })).toBe("INVALID")
    expect(await anu.codeOf(OPEN_PIN, { proof })).toBe("TOO_MANY_REQUESTS")
    await clearLimits()
  })

  it("locks one chat or all, and only where there is one", async () => {
    for (const [query, values] of [
      [LOCK_ALL, { on: true }],
      [ARRANGE, { id: chat, locked: true }],
    ] as const)
      expect(await bala.codeOf(query, values)).toBe("CONFLICT")
    await anu.do(LOCK_ALL, { on: true })
    await anu.do(ARRANGE, { id: chat, locked: true })
    const entryOf = ({ chats }: Awaited<ReturnType<Device["home"]>>) =>
      chats.find(({ id }) => id === chat)
    expect((await anu.home()).pin).toMatchObject({ locksAll: true })
    expect(entryOf(await anu.home())).toMatchObject({ locked: true })
    // The other person does not learn of it.
    expect(entryOf(await bala.home())).toMatchObject({ locked: false })
  })

  it("can be changed, which keeps the locks, and removed, which takes them off", async () => {
    await anu.load()
    await anu.setPin("green umbrella")
    expect((await anu.home()).pin).toMatchObject({ locksAll: true })
    const old = await anu.proofOf("48201736")
    expect(await anu.codeOf(CHECK_PIN, { proof: old })).toBe("INVALID")
    await anu.do(CHECK_PIN, { proof: await anu.proofOf("green umbrella") })
    await forgetProof(anu.person)
    expect(await anu.codeOf(REMOVE_PIN)).toBe("PROOF_REQUIRED")
    await anu.do(`mutation($answer: String!) { proveIdentity(answer: $answer) }`, {
      answer: "correct horse battery",
    })
    await anu.do(REMOVE_PIN)
    const home = await anu.home()
    expect(home.pin).toBeNull()
    expect(home.chats.some(({ locked }) => locked)).toBe(false)
    expect(await anu.read(chat)).toContain("Vanakkam Bala")
  })

  it("is not for a login that strangers share", async () => {
    const setDemo = (demo: boolean) =>
      superuser((client) =>
        client.query("update users set demo = $1 where id = $2", [demo, bala.person.id])
      )
    await setDemo(true)
    await expect(bala.setPin("48201736")).rejects.toThrow(/NOT_ALLOWED/)
    for (let count = 0; count < 4; count++)
      await new Device(bala.person, place.at).start()
    expect((await bala.state()).devices).toHaveLength(3)
    await setDemo(false)
    await bala.start()
    await clearLimits()
  })
})

describe("the super admin", () => {
  it("is the owner, needs an authenticator app and a reason, and leaves a trace", async () => {
    const reason = "Complaint about a wrong rate, 31 December"
    for (const query of [ALL, ADMIN_KEYS])
      expect(await anu.codeOf(query)).toBe("NOT_ALLOWED")
    expect(await anu.codeOf(OPEN, { id: chat, reason })).toBe("NOT_ALLOWED")
    await anu.say(chat, "Welcome back")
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
      await owner.do<
        { id: string; exchangeKey: string; ownerKeysId: string; sealed: string }[]
      >(ADMIN_KEYS)
    const { exchangeKey, ownerKeysId, sealed } = adminKey
    const [{ set }] = await owner.secrets()
    const context = adminContext(exchangeKey, ownerKeysId)
    await expect(
      openSealed(sealed, [...anu.sets.values()][0], set.signingKey, context)
    ).rejects.toThrow()
    const secret = await openSealed(
      sealed,
      owner.sets.get(ownerKeysId)!,
      set.signingKey,
      context
    )
    const mine = { exchange: (await readyKeys(secret)).exchange, exchangeKey }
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
    for (const query of [ADMIN_KEY, SWITCH_ON])
      expect(await anu.codeOf(query, { values: await newAdminKey(anu) })).toBe(
        "NOT_ALLOWED"
      )
    expect((await anu.chat(chat)).keyFits).toBe(true)
    // Another device of the owner does not take the place of a key that works.
    await switchOn(owner)
    expect((await anu.chat(chat)).keyFits).toBe(true)
    await owner.do(ADMIN_KEY, { values: await newAdminKey(owner) })
    expect((await anu.chat(chat)).keyFits).toBe(false)
    await anu.say(chat, "With the new key")
    expect((await bala.read(chat)).at(-1)).toBe("With the new key")
    expect(await owner.do<unknown[]>(ADMIN_KEYS)).toHaveLength(2)
  })
})
