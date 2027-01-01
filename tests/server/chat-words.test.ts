import { beforeAll, describe, expect, it } from "vitest"
import {
  adminContext,
  keyContext,
  openChatKey,
  openSealed,
  readyKeys,
} from "@/shared/chat/crypto"
import {
  asDatabaseUser,
  createOrganisation,
  join,
  superuser,
  type TestOrganisation,
} from "./browser"
import {
  ADMIN_KEYS,
  CHAT,
  DELETE,
  Device,
  readWith,
  SEND,
  START,
  switchOn,
  type Chat,
} from "./chat-device"

const RULES = `query($at: PlaceInput!) { chatWordRules(at: $at) { isOn usesStarter words } }`
const SAVE = `mutation($at: PlaceInput!, $rules: ChatWordRulesInput!) { saveChatWordRules(at: $at, rules: $rules) }`
const GROUP = `mutation($at: PlaceInput!, $name: String!, $people: [ID!]!) { createChatGroup(at: $at, name: $name, people: $people) }`
const RENAME = `mutation($at: PlaceInput!, $id: ID!, $name: String!) { renameChatGroup(at: $at, id: $id, name: $name) }`
const ABOUT = `mutation($at: PlaceInput!, $about: String!) { saveChatAbout(at: $at, about: $about) }`
const REPORT = `mutation($at: PlaceInput!, $id: ID!, $reason: String!) { reportChatMessage(at: $at, id: $id, reason: $reason) }`
const REPORTS = `query($at: PlaceInput!) { chatReports(at: $at) { messageId chatId chatName authorId authorName reasons reporters before version senderKeysId signingKey clientId sealed adminKeyId adminSealed makerSigningKey } }`
const FINISH = `mutation($at: PlaceInput!, $id: ID!) { finishChatReport(at: $at, id: $id) }`
const STOP = `mutation($at: PlaceInput!, $personId: ID!, $days: Int) { stopChatWriting(at: $at, personId: $personId, days: $days) }`
const STOPS = `query($at: PlaceInput!) { chatStops(at: $at) { userId name } }`
const WAITING = `query($at: PlaceInput!) { chatHome(at: $at) { reports stoppedUntil } }`
const EDIT = `mutation($at: PlaceInput!, $id: ID!, $values: SealedAgainInput!) { editChatMessage(at: $at, id: $id, values: $values) }`
const STATUS = `mutation($at: PlaceInput!) { startStatus(at: $at) }`

type Report = {
  messageId: string
  chatId: string
  chatName: string
  authorName: string
  reasons: string[]
  reporters: string[]
  before: number
  version: number
  senderKeysId: string
  signingKey: string
  clientId: string
  sealed: string
  adminKeyId: string
  adminSealed: string
  makerSigningKey: string
}

let place: TestOrganisation
let owner: Device, anu: Device, bala: Device, chitra: Device, stranger: Device
let group: string
beforeAll(async () => {
  place = await createOrganisation()
  const device = async (name: string) =>
    new Device(await join(place, "Viewer", "chennai", name), place.at)
  owner = new Device(place.owner, place.at)
  anu = await device("Anu")
  bala = await device("Bala")
  chitra = await device("Chitra")
  await switchOn(owner)
  await Promise.all([anu, bala, chitra].map((one) => one.start()))
  const other = await createOrganisation("Other Mills")
  stranger = new Device(other.owner, other.at)
  group = await anu.do<string>(GROUP, {
    name: "Diwali sale",
    people: [bala.person.id, chitra.person.id],
  })
})
const rules = (values: object = {}) => ({
  rules: { isOn: true, usesStarter: true, words: [], ...values },
})
const lastOf = async (who: Device, chat: string) =>
  (await who.do<Chat>(CHAT, { id: chat })).messages.find(({ sealed }) => sealed)!

describe("the list of unwanted words", () => {
  it("is on from the start, goes to everybody, and only the owner changes it", async () => {
    expect(await anu.do(RULES)).toEqual({ isOn: true, usesStarter: true, words: [] })
    expect(await anu.codeOf(SAVE, rules())).toBe("NOT_ALLOWED")
    await owner.do(
      SAVE,
      rules({ words: [" Lazy ", "STUPID*", "lazy", "1", "get  lost"] })
    )
    expect(await bala.do(RULES)).toMatchObject({ words: ["get lost", "lazy", "stupid*"] })
    expect(await stranger.do(RULES)).toMatchObject({ words: [] })
  })

  it("is refused by the server where it can read", async () => {
    const people = [bala.person.id]
    expect(await anu.codeOf(GROUP, { name: "L.a.z.y people", people })).toBe("INVALID")
    expect(await anu.codeOf(RENAME, { id: group, name: "Stupidity" })).toBe("INVALID")
    expect(await anu.codeOf(ABOUT, { about: "So lazyyy" })).toBe("INVALID")
    await anu.do(RENAME, { id: group, name: "Diwali and Pongal" })
    await owner.do(SAVE, rules({ isOn: false, words: ["lazy"] }))
    await anu.do(ABOUT, { about: "So lazy" })
    await owner.do(SAVE, rules({ words: ["lazy"] }))
  })

  it("cannot be changed in the database by anybody else", async () => {
    await asDatabaseUser(process.env.DATABASE_URL!, async (client) => {
      const { rows } = await client.query("select current_user as name")
      expect(rows).toHaveLength(1)
      await client.query("begin")
      await client.query(
        "select set_config('app.user_id', $1, true), set_config('app.branch_ids', 'all', true), set_config('app.org_id', $2, true)",
        [anu.person.id, await orgId()]
      )
      const { rowCount } = await client.query("update chat_word_rules set is_on = false")
      expect(rowCount).toBe(0)
      await expect(client.query("select * from chat_reports")).rejects.toThrow(
        /permission denied/
      )
      await client.query("rollback")
    })
  })
})

const orgId = async () => {
  let id = ""
  await superuser(async (client) => {
    id = (
      await client.query("select id from organisations where slug = $1", [place.slug])
    ).rows[0].id
  })
  return id
}

/** As the device of the owner does it. */
async function open(report: Report) {
  const [adminKey] =
    await owner.do<{ exchangeKey: string; ownerKeysId: string; sealed: string }[]>(
      ADMIN_KEYS
    )
  const [{ set }] = await owner.secrets()
  const secret = await openSealed(
    adminKey.sealed,
    owner.sets.get(adminKey.ownerKeysId)!,
    set.signingKey,
    adminContext(adminKey.exchangeKey, adminKey.ownerKeysId)
  )
  const { exchange } = await readyKeys(secret)
  const key = await openChatKey(
    report.adminSealed,
    { exchange, exchangeKey: adminKey.exchangeKey },
    report.makerSigningKey,
    keyContext(report.chatId, report.version, report.adminKeyId)
  )
  return readWith(key, report.chatId, report)
}

describe("a reported message", () => {
  it("reaches only the owner, once, also when it is deleted afterwards", async () => {
    await bala.say(group, "You are useless")
    const { id } = await lastOf(anu, group)
    await anu.do(REPORT, { id, reason: "insult" })
    await anu.do(REPORT, { id, reason: "insult" })
    await chitra.do(REPORT, { id, reason: "words" })
    await bala.do(DELETE, { id })

    for (const who of [anu, bala])
      for (const query of [REPORTS, STOPS])
        expect(await who.codeOf(query)).toBe("NOT_ALLOWED")
    expect(await anu.do(WAITING)).toMatchObject({ reports: 0 })
    expect(await owner.do(WAITING)).toMatchObject({ reports: 1 })
    const reports = await owner.do<Report[]>(REPORTS)
    expect(reports).toMatchObject([
      {
        messageId: id,
        chatName: "Diwali and Pongal",
        authorName: "Bala",
        reasons: ["insult", "words"],
        reporters: ["Anu", "Chitra"],
        before: 0,
      },
    ])
    // It is opened with the signature of its author, so nobody can make one up.
    expect(await open(reports[0])).toBe("You are useless")
    await expect(
      open({ ...reports[0], signingKey: (await anu.state()).sets[0].signingKey })
    ).rejects.toThrow()
  })

  it("cannot be one's own, of a status, or of a chat the person is not in", async () => {
    await anu.say(group, "Mine")
    const mine = await lastOf(anu, group)
    expect(await anu.codeOf(REPORT, { id: mine.id, reason: "other" })).toBe("NOT_FOUND")
    expect(await bala.codeOf(REPORT, { id: mine.id, reason: "because" })).toBe("INVALID")
    const chat = await anu.do<string>(START, { personId: bala.person.id })
    await bala.say(chat, "Only for Anu")
    const { id } = await lastOf(anu, chat)
    for (const who of [chitra, owner, stranger])
      expect(await who.codeOf(REPORT, { id, reason: "other" })).toBe("NOT_FOUND")
    const status = await bala.do<string>(STATUS)
    await bala.say(status, "At the fair")
    const post = await lastOf(anu, status)
    expect(await anu.codeOf(REPORT, { id: post.id, reason: "other" })).toBe("NOT_FOUND")
  })

  it("is erased when the owner is done with it", async () => {
    const [{ messageId }] = await owner.do<Report[]>(REPORTS)
    expect(await anu.codeOf(FINISH, { id: messageId })).toBe("NOT_ALLOWED")
    await owner.do(FINISH, { id: messageId })
    expect(await owner.do(REPORTS)).toEqual([])
    await superuser(async (client) => {
      const { rows } = await client.query(
        "select sealed from chat_reports where message_id = $1",
        [messageId]
      )
      expect(rows).toEqual([{ sealed: null }, { sealed: null }])
    })
    await bala.say(group, "Again useless")
    const { id } = await lastOf(anu, group)
    await anu.do(REPORT, { id, reason: "insult" })
    expect(await owner.do(REPORTS)).toMatchObject([{ before: 1 }])
  })
})

describe("somebody who was stopped", () => {
  it("reads, but does not write, change or make groups until it is over", async () => {
    await bala.say(group, "Before")
    const before = await lastOf(bala, group)
    const personId = bala.person.id
    expect(await anu.codeOf(STOP, { personId, days: 1 })).toBe("NOT_ALLOWED")
    expect(await owner.codeOf(STOP, { personId, days: 2 })).toBe("INVALID")
    await owner.do(STOP, { personId, days: 1 })

    expect(await bala.do(WAITING)).toMatchObject({ stoppedUntil: expect.any(String) })
    expect(await owner.do(STOPS)).toEqual([{ userId: personId, name: "Bala" }])
    const values = await bala.seal(group, "I go on")
    expect(await bala.codeOf(SEND, { id: group, values })).toBe("NOT_ALLOWED")
    const { keysId, version, sealed } = values
    expect(
      await bala.codeOf(EDIT, { id: before.id, values: { keysId, version, sealed } })
    ).toBe("NOT_ALLOWED")
    expect(await bala.codeOf(GROUP, { name: "Mine", people: [anu.person.id] })).toBe(
      "NOT_ALLOWED"
    )
    await anu.say(group, "For all")
    expect((await bala.read(group)).at(-1)).toBe("For all")

    await superuser((client) =>
      client.query("update chat_stops set until = now() - interval '1 minute'")
    )
    await bala.say(group, "Back after a day")
    await owner.do(STOP, { personId, days: 7 })
    await owner.do(STOP, { personId, days: null })
    await bala.say(group, "Allowed again")
    expect(await owner.do(STOPS)).toEqual([])
  })

  it("is never the owner, or somebody of another company", async () => {
    for (const { person } of [owner, stranger])
      expect(await owner.codeOf(STOP, { personId: person.id, days: 1 })).toBe("NOT_FOUND")
  })
})
