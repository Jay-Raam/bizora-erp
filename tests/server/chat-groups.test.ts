import { eq } from "drizzle-orm"
import sharp from "sharp"
import { beforeAll, describe, expect, it } from "vitest"
import { authDatabase } from "@/server/db/client"
import { users } from "@/server/db/schema"
import { handlePhoto, handlePhotoUpload } from "@/server/http/chat-photo-handler"
import {
  messageContext,
  openMessage,
  reactionContext,
  sealMessage,
  securityCode,
} from "@/shared/chat/crypto"
import {
  APP,
  asDatabaseUser,
  createOrganisation,
  join,
  superuser,
  type TestOrganisation,
} from "./browser"
import { DELETE, Device, SEND, START, switchOn, UNREAD } from "./chat-device"

const CREATE = `mutation($at: PlaceInput!, $name: String!, $people: [ID!]!) { createChatGroup(at: $at, name: $name, people: $people) }`
const RENAME = `mutation($at: PlaceInput!, $id: ID!, $name: String!) { renameChatGroup(at: $at, id: $id, name: $name) }`
const ADD = `mutation($at: PlaceInput!, $id: ID!, $people: [ID!]!) { addToChatGroup(at: $at, id: $id, people: $people) }`
const TAKE = `mutation($at: PlaceInput!, $id: ID!, $personId: ID!) { takeFromChatGroup(at: $at, id: $id, personId: $personId) }`
const ADMIN = `mutation($at: PlaceInput!, $id: ID!, $personId: ID!, $isAdmin: Boolean!) { setChatGroupAdmin(at: $at, id: $id, personId: $personId, isAdmin: $isAdmin) }`
const EDIT = `mutation($at: PlaceInput!, $id: ID!, $values: SealedAgainInput!) { editChatMessage(at: $at, id: $id, values: $values) }`
const REACT = `mutation($at: PlaceInput!, $id: ID!, $values: SealedAgainInput) { reactToChatMessage(at: $at, id: $id, values: $values) }`
const ARRANGE = `mutation($at: PlaceInput!, $id: ID!, $pinned: Boolean!, $muted: Boolean!) { arrangeChat(at: $at, id: $id, pinned: $pinned, muted: $muted, locked: false) }`
const ABOUT = `mutation($at: PlaceInput!, $about: String!) { saveChatAbout(at: $at, about: $about) }`
const NO_PHOTO = `mutation($at: PlaceInput!) { removeChatPhoto(at: $at) }`

let place: TestOrganisation
let owner: Device, anu: Device, bala: Device, chitra: Device, deepa: Device
let group: string
beforeAll(async () => {
  place = await createOrganisation()
  const device = async (role: string, branch: string, name: string) =>
    new Device(await join(place, role, branch, name), place.at)
  owner = new Device(place.owner, place.at)
  anu = await device("Accountant", "chennai", "Anu")
  bala = await device("Viewer", "madurai", "Bala")
  chitra = await device("Accountant", "chennai", "Chitra")
  deepa = await device("Viewer", "chennai", "Deepa")
  await switchOn(owner)
  await Promise.all([anu.start(), bala.start(), chitra.start()])
  group = await anu.do<string>(CREATE, { name: "Diwali sale", people: [bala.person.id] })
})
const notesOf = async (who: Device) =>
  (await who.chat(group)).messages.toReversed().flatMap(({ note }) => note?.kind ?? [])
const texts = async (who: Device) =>
  (await who.read(group)).filter((text) => text !== null)

describe("a group", () => {
  it("is read by its people, and shows who made it", async () => {
    await anu.say(group, "Discount list by Friday")
    await bala.say(group, "Seri")
    expect(await texts(bala)).toEqual(["Discount list by Friday", "Seri"])
    expect(await notesOf(bala)).toEqual(["created"])
    expect((await bala.home()).chats[0]).toMatchObject({
      id: group,
      kind: "group",
      personId: null,
      name: "Diwali sale",
      unread: 1,
    })
    expect(
      await chitra.codeOf(SEND, { id: group, values: await anu.seal(group, "x") })
    ).toBe("NOT_FOUND")
    expect((await chitra.home()).chats).toEqual([])
  })

  it("is changed only by its admins", async () => {
    for (const [query, variables] of [
      [ADD, { people: [chitra.person.id] }],
      [RENAME, { name: "Mine now" }],
      [TAKE, { personId: anu.person.id }],
      [ADMIN, { personId: bala.person.id, isAdmin: true }],
    ] as const)
      for (const who of [bala, chitra])
        expect(await who.codeOf(query, { id: group, ...variables })).toBe("NOT_ALLOWED")
    // Nobody without a PIN, and nobody of another company.
    expect(await anu.codeOf(ADD, { id: group, people: [deepa.person.id] })).toBe(
      "CONFLICT"
    )
    const other = await createOrganisation()
    expect(await anu.codeOf(ADD, { id: group, people: [other.owner.id] })).toBe(
      "CONFLICT"
    )
    const outsider = new Device(other.owner, other.at)
    expect(await outsider.codeOf(TAKE, { id: group, personId: anu.person.id })).toBe(
      "NOT_ALLOWED"
    )
  })

  it("shows a new person only what comes after them", async () => {
    await anu.do(ADD, { id: group, people: [chitra.person.id] })
    expect((await anu.chat(group)).keyFits).toBe(false)
    await anu.say(group, "Welcome Chitra")
    expect(await texts(chitra)).toEqual(["Welcome Chitra"])
    expect(await notesOf(chitra)).toEqual(["added"])
    expect(
      (await chitra.chat(group)).messages.every(({ sealed, note }) => sealed ?? note)
    ).toBe(true)
  })

  it("closes at once for somebody who is taken out", async () => {
    await anu.do(TAKE, { id: group, personId: bala.person.id })
    expect((await bala.home()).chats).toEqual([])
    const { version } = await anu.chat(group)
    await anu.say(group, "Without Bala")
    // A new key, which they do not get even if their device kept the old one.
    const now = await anu.chat(group)
    expect(now.version).toBe(version + 1)
    expect(now.receivers.map(({ userId }) => userId).sort()).toEqual(
      [anu.person.id, chitra.person.id].sort()
    )
    expect(await notesOf(anu)).toEqual(["created", "added", "removed"])
  })

  it("goes on when its only admin leaves", async () => {
    await anu.do(TAKE, { id: group, personId: anu.person.id })
    const { iAmAdmin } = await chitra.chat(group)
    expect(iAmAdmin).toBe(true)
    await chitra.do(RENAME, { id: group, name: "Pongal sale" })
    await chitra.do(ADD, { id: group, people: [anu.person.id, bala.person.id] })
    await chitra.do(ADMIN, { id: group, personId: anu.person.id, isAdmin: true })
    expect((await anu.chat(group)).iAmAdmin).toBe(true)
    // There is an admin again, so being in it longest gives nothing.
    expect((await chitra.chat(group)).iAmAdmin).toBe(false)
    expect((await bala.home()).chats[0].name).toBe("Pongal sale")
    expect((await notesOf(chitra)).slice(-5)).toEqual([
      "left",
      "renamed",
      "added",
      "added",
      "madeAdmin",
    ])
  })

  it("cannot be entered or annotated with a query of one's own", async () => {
    const { rows } = await new Promise<{ rows: { id: string }[] }>((resolve) =>
      superuser(async (client) =>
        resolve(
          await client.query("select id from organisations where slug = $1", [place.slug])
        )
      )
    )
    const attempt = (user: string, sql: string, values: unknown[]) =>
      asDatabaseUser(process.env.DATABASE_URL!, async (client) => {
        await client.query("begin")
        await client.query(
          `select set_config('app.user_id', $1, true), set_config('app.org_id', $2, true),
            set_config('app.branch_ids', 'all', true)`,
          [user, rows[0].id]
        )
        return client.query(sql, values)
      })
    const join = "insert into chat_members (org_id, chat_id, user_id) values ($1, $2, $3)"
    const me = deepa.person.id
    await expect(attempt(me, join, [rows[0].id, group, me])).rejects.toThrow(
      /permission denied/
    )
    for (const hidden of [
      `select chat_note('${group}', '{"kind":"left"}')`,
      `select put_in_group('${group}', array['${me}']::uuid[])`,
    ])
      await expect(attempt(me, hidden, [])).rejects.toThrow(/permission denied/)
    await expect(
      attempt(
        anu.person.id,
        `insert into chat_messages (org_id, chat_id, sender_id, client_id, note)
          values ($1, $2, $3, gen_random_uuid(), '{"kind":"left"}')`,
        [rows[0].id, group, anu.person.id]
      )
    ).rejects.toThrow(/row-level security/)
  })
})

describe("a message", () => {
  const seal = async (
    who: Device,
    content: object,
    contextOf: (version: number) => string
  ) => {
    const chat = await who.chat(group)
    const key = await who.openKey(
      chat.keys.find(({ version }) => version === chat.version)!,
      group
    )
    const { version } = chat
    return {
      version,
      keysId: who.keysId,
      sealed: await sealMessage(content, key, who.keys.signing, contextOf(version)),
    }
  }

  it("can be changed by its author for fifteen minutes", async () => {
    await anu.say(group, "Rate is 1,520")
    const [message] = (await anu.chat(group)).messages
    const values = await seal(anu, { text: "Rate is 1,250" }, (version) =>
      messageContext(group, version, anu.keysId, message.clientId)
    )
    await anu.do(EDIT, { id: message.id, values })
    expect((await texts(bala)).at(-1)).toBe("Rate is 1,250")
    expect((await bala.chat(group)).messages[0].editedAt).not.toBeNull()
    const asBala = { ...values, keysId: bala.keysId }
    expect(await bala.codeOf(EDIT, { id: message.id, values: asBala })).toBe(
      "NOT_ALLOWED"
    )
    await superuser((client) =>
      client.query(
        "update chat_messages set sent_at = now() - interval '16 minutes' where id = $1",
        [message.id]
      )
    )
    expect(await anu.codeOf(EDIT, { id: message.id, values })).toBe("NOT_ALLOWED")
  })

  it("gets one encrypted reaction from each person", async () => {
    await anu.say(group, "Stock is counted")
    const [message] = (await anu.chat(group)).messages
    const sealed = (emoji: string) =>
      seal(bala, { emoji }, (version) =>
        reactionContext(group, version, bala.keysId, message.id)
      )
    await bala.do(REACT, { id: message.id, values: await sealed("👍") })
    await bala.do(REACT, { id: message.id, values: await sealed("🙏") })
    const chat = await anu.chat(group)
    expect(chat.reactions).toHaveLength(1)
    const [reaction] = chat.reactions
    const key = await anu.openKey(
      chat.keys.find(({ version }) => version === reaction.version)!,
      group
    )
    const context = reactionContext(group, reaction.version, bala.keysId, message.id)
    expect(await openMessage(reaction.sealed, key, reaction.signingKey, context)).toEqual(
      {
        emoji: "🙏",
      }
    )
    expect(await deepa.codeOf(REACT, { id: message.id, values: null })).toBe("NOT_FOUND")
    await bala.do(REACT, { id: message.id, values: null })
    expect((await anu.chat(group)).reactions).toEqual([])
    // With the message, its reactions go too.
    await bala.do(REACT, { id: message.id, values: await sealed("👍") })
    await anu.do(DELETE, { id: message.id })
    expect((await anu.chat(group)).reactions).toEqual([])
  })
})

describe("a chat in the list", () => {
  it("stays on top when pinned, and does not count when muted, only for that person", async () => {
    const direct = await chitra.do<string>(START, { personId: bala.person.id })
    await chitra.say(direct, "Hello Bala")
    expect((await bala.home()).chats[0].id).toBe(direct)
    const before = await bala.do<number>(UNREAD)
    await bala.do(ARRANGE, { id: group, pinned: true, muted: true })
    const [first] = (await bala.home()).chats
    expect(first).toMatchObject({ id: group, pinned: true, muted: true })
    expect(await bala.do<number>(UNREAD)).toBe(before - first.unread)
    expect((await anu.home()).chats.find(({ id }) => id === group)).toMatchObject({
      pinned: false,
      muted: false,
    })
    expect(await deepa.codeOf(ARRANGE, { id: group, pinned: true, muted: false })).toBe(
      "NOT_FOUND"
    )
  })
})

describe("a profile", () => {
  const headers = (who: Device) => ({
    origin: APP,
    "sec-fetch-site": "same-origin",
    "x-keel-request": "1",
    cookie: [...who.person.browser.cookies]
      .map(([name, value]) => `${name}=${value}`)
      .join("; "),
  })
  const upload = (who: Device, content: Uint8Array) => {
    const form = new FormData()
    form.set("organisation", place.slug)
    form.set("file", new File([new Uint8Array(content)], "me.jpg"))
    return handlePhotoUpload(
      new Request(`${APP}/api/chat/photo`, {
        method: "POST",
        headers: headers(who),
        body: form,
      })
    )
  }
  const photo = (who: Device, person: string, slug = place.slug) =>
    handlePhoto(
      new Request(`${APP}/api/chat/photo?organisation=${slug}&person=${person}`, {
        headers: headers(who),
      })
    )

  it("shows a small photo, a few words and the job to the team only", async () => {
    const large = await sharp({
      create: { width: 900, height: 600, channels: 3, background: "#0a7" },
    })
      .withExif({ IFD0: { Copyright: "Anu at home" } })
      .jpeg()
      .toBuffer()
    expect((await upload(anu, large)).status).toBe(200)
    await anu.do(ABOUT, { about: "At the Chennai desk till 6" })
    const seen = (await bala.home()).people.find(({ id }) => id === anu.person.id)!
    expect(seen).toMatchObject({ about: "At the Chennai desk till 6" })
    expect(seen.photo).not.toBeNull()
    const answer = Buffer.from(await (await photo(bala, anu.person.id)).arrayBuffer())
    expect(await sharp(answer).metadata()).toMatchObject({ width: 256, height: 256 })
    expect(answer.includes("Anu at home")).toBe(false)

    const other = await createOrganisation()
    const outsider = new Device(other.owner, other.at)
    expect((await photo(outsider, anu.person.id)).status).toBe(404)
    expect((await photo(outsider, anu.person.id, other.slug)).status).toBe(404)
    expect((await upload(bala, Buffer.from("<svg onload=alert(1)>"))).status).toBe(400)
    await anu.do(NO_PHOTO)
    expect((await photo(bala, anu.person.id)).status).toBe(404)
  })

  it("cannot be changed by a shared demo login, which may chat", async () => {
    await authDatabase()
      .update(users)
      .set({ demo: true })
      .where(eq(users.id, bala.person.id))
    expect(await bala.codeOf(ABOUT, { about: "Hacked" })).toBe("NOT_ALLOWED")
    expect((await upload(bala, Buffer.from("x"))).status).toBe(403)
    await bala.say(group, "Still here")
    expect((await texts(anu)).at(-1)).toBe("Still here")
  })

  it("has a security code that both sides see alike, and that changes with new keys", async () => {
    const keysOf = async (who: Device) => {
      const { receivers } = await who.chat(group)
      return (person: Device) =>
        receivers.find(({ userId }) => userId === person.person.id)!
    }
    const [byAnu, byBala] = [await keysOf(anu), await keysOf(bala)]
    const code = await securityCode(byAnu(anu), byAnu(bala))
    expect(code).toMatch(/^(\d{5} ){11}\d{5}$/)
    expect(await securityCode(byBala(bala), byBala(anu))).toBe(code)
    expect(await securityCode(byAnu(anu), byAnu(chitra))).not.toBe(code)
  })
})
