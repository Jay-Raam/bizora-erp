import { createECDH, randomBytes } from "node:crypto"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import relay, { readTicket, readWakeTicket } from "../../relay/worker"
import { attendToMeetings } from "@/server/modules/chat/meetings.service"
import {
  makeRelayTicket,
  makeWakeTicket,
  relayPublicKey,
} from "@/server/security/relay-ticket"
import { makePhrase } from "@/shared/chat/crypto"
import { createOrganisation, join, superuser, type TestOrganisation } from "./browser"
import { CHAT, Device, HOME, switchOn, type Chat, type Home } from "./chat-device"

const PLAN = `mutation($at: PlaceInput!, $values: MeetingInput!, $people: [ID!]!) { planMeeting(at: $at, values: $values, people: $people) }`
const CHANGE = `mutation($at: PlaceInput!, $id: ID!, $values: MeetingInput!) { changeMeeting(at: $at, id: $id, values: $values) }`
const CANCEL = `mutation($at: PlaceInput!, $id: ID!) { cancelMeeting(at: $at, id: $id) }`
const JOIN = `mutation($at: PlaceInput!, $id: ID!) { joinMeeting(at: $at, id: $id) }`
const LINK = `query($at: PlaceInput!, $id: ID!) { meetingInvitation(at: $at, id: $id) { title minutes host } }`
const LIST = `query($at: PlaceInput!) { chatHome(at: $at) { meetings { chatId startsAt minutes isOpen isCancelled } } }`
const SAVE = `mutation($endpoint: String!, $publicKey: String!, $secret: String!) { savePushDevice(endpoint: $endpoint, publicKey: $publicKey, secret: $secret) }`
const MINUTE = 60_000

const inMinutes = (minutes: number) =>
  new Date(Date.now() + minutes * MINUTE).toISOString()
const meeting = (values: object = {}) => ({
  title: "Stock review",
  startsAt: inMinutes(120),
  minutes: 30,
  isOpen: true,
  ...values,
})
type Listed = { chatId: string; minutes: number; isOpen: boolean; isCancelled: boolean }
const listOf = async (who: Device) =>
  (await who.do<{ meetings: Listed[] }>(LIST)).meetings
const notesOf = async (who: Device, id: string) =>
  (await who.do<Chat>(CHAT, { id })).messages.map(({ note }) => note?.kind)

/** What waits to be sent to this person about this meeting. */
async function noticesOf(who: Device, chatId: string) {
  let found: { tag: string; body: string; path: string }[] = []
  await superuser(async (client) => {
    found = (
      await client.query(
        "select tag, body, path from push_notices where user_id = $1 and tag like '%' || $2 order by id",
        [who.person.id, chatId]
      )
    ).rows
  })
  return found
}

let place: TestOrganisation
let owner: Device, anu: Device, bala: Device, chitra: Device, stranger: Device
beforeAll(async () => {
  place = await createOrganisation()
  const device = async (name: string) =>
    new Device(await join(place, "Viewer", "chennai", name), place.at)
  owner = new Device(place.owner, place.at)
  anu = await device("Anu")
  bala = await device("Bala")
  chitra = await device("Chitra")
  await switchOn(owner, makePhrase())
  await Promise.all([anu, bala, chitra].map((one) => one.setPin("48201736")))
  const other = await createOrganisation("Other Mills")
  stranger = new Device(other.owner, other.at)
  for (const who of [anu, bala]) {
    const keys = createECDH("prime256v1")
    keys.generateKeys()
    await who.person.browser.do(SAVE, {
      endpoint: `https://fcm.googleapis.com/fcm/send/${randomBytes(12).toString("hex")}`,
      publicKey: keys.getPublicKey().toString("base64url"),
      secret: randomBytes(16).toString("base64url"),
    })
  }
})

describe("a meeting", () => {
  it("is a chat of its own for the people invited, who are told", async () => {
    const id = await anu.do<string>(PLAN, {
      values: meeting(),
      people: [bala.person.id],
    })
    for (const who of [anu, bala])
      expect(await listOf(who)).toMatchObject([
        { chatId: id, minutes: 30, isOpen: true, isCancelled: false },
      ])
    expect(await listOf(chitra)).toEqual([])
    const { chats } = await bala.do<Home>(HOME)
    expect(chats.find((chat) => chat.id === id)).toMatchObject({
      kind: "meeting",
      name: "Stock review",
    })
    expect(await notesOf(bala, id)).toEqual(["planned"])
    const [told] = await noticesOf(bala, id)
    expect(told.body).toMatch(/^Anu invites you, \d+ \w+, \d+:\d\d [ap]m$/)
    expect(told.path).toBe(`/o/${place.slug}/b/all/chat?group=${id}`)
    expect(await noticesOf(anu, id)).toEqual([])
    await anu.say(id, "Please bring the list")
  })

  it("is moved and cancelled only by its admin", async () => {
    const id = await anu.do<string>(PLAN, {
      values: meeting(),
      people: [bala.person.id],
    })
    const later = meeting({ title: "Stock and prices", startsAt: inMinutes(300) })
    for (const who of [bala, chitra, stranger]) {
      expect(await who.codeOf(CHANGE, { id, values: later })).toBe("NOT_ALLOWED")
      expect(await who.codeOf(CANCEL, { id })).toBe("NOT_ALLOWED")
    }
    await anu.do(CHANGE, { id, values: later })
    expect((await notesOf(bala, id)).toSorted()).toEqual(["moved", "planned", "renamed"])
    await anu.do(CANCEL, { id })
    await anu.do(CANCEL, { id })
    expect((await listOf(bala)).find((one) => one.chatId === id)?.isCancelled).toBe(true)
    expect((await notesOf(bala, id)).filter((kind) => kind === "cancelled")).toHaveLength(
      1
    )
    expect((await noticesOf(bala, id)).map(({ body }) => body).slice(1)).toEqual([
      expect.stringMatching(/^Moved to /),
      "Cancelled",
    ])
    expect(await anu.codeOf(CHANGE, { id, values: later })).toBe("NOT_ALLOWED")
  })

  it("refuses a time that is over, an odd length and nobody invited", async () => {
    const plan = (values: object, people = [bala.person.id]) =>
      anu.codeOf(PLAN, { values: meeting(values), people })
    expect(await plan({ startsAt: inMinutes(-60) })).toBe("INVALID")
    expect(await plan({ minutes: 31 })).toBe("INVALID")
    expect(await plan({ title: " " })).toBe("INVALID")
    expect(await plan({ isOpen: false }, [])).toBe("INVALID")
    // People can come in with the link of this one.
    expect(await plan({}, [])).toBeUndefined()
    expect(await plan({}, [stranger.person.id])).toBe("CONFLICT")
  })
})

describe("the link of a meeting", () => {
  it("lets in somebody of the company, and nobody else", async () => {
    const id = await anu.do<string>(PLAN, {
      values: meeting(),
      people: [bala.person.id],
    })
    await anu.say(id, "From before")
    expect(await chitra.do(LINK, { id })).toEqual({
      title: "Stock review",
      minutes: 30,
      host: "Anu",
    })
    expect(await chitra.codeOf(CHAT, { id })).toBe("NOT_FOUND")
    expect(await stranger.codeOf(LINK, { id })).toBe("NOT_FOUND")
    expect(await stranger.codeOf(JOIN, { id })).toBe("NOT_ALLOWED")
    await chitra.do(JOIN, { id })
    await chitra.do(JOIN, { id })
    const { members, messages } = await chitra.do<Chat>(CHAT, { id })
    expect(members).toHaveLength(3)
    // What was written before is not for somebody who came later.
    expect(messages.every((message) => message.sealed === null)).toBe(true)
    expect((await notesOf(anu, id)).filter((kind) => kind === "joined")).toHaveLength(1)
  })

  it("does nothing for a closed, a cancelled and an old one, or for another chat", async () => {
    const closed = await anu.do<string>(PLAN, {
      values: meeting({ isOpen: false }),
      people: [bala.person.id],
    })
    const cancelled = await anu.do<string>(PLAN, {
      values: meeting(),
      people: [bala.person.id],
    })
    await anu.do(CANCEL, { id: cancelled })
    const old = await anu.do<string>(PLAN, {
      values: meeting(),
      people: [bala.person.id],
    })
    await superuser((client) =>
      client.query(
        "update chat_meetings set starts_at = now() - interval '2 days' where chat_id = $1",
        [old]
      )
    )
    const { chats } = await owner.do<Home>(HOME)
    const notMeetings = chats.filter(({ kind }) => kind !== "meeting").map(({ id }) => id)
    for (const id of [closed, cancelled, old, ...notMeetings]) {
      expect(await chitra.codeOf(LINK, { id })).toBe("NOT_FOUND")
      expect(await chitra.codeOf(JOIN, { id })).toBe("NOT_ALLOWED")
    }
  })
})

describe("the reminder", () => {
  const alarms: { url: string; at: number | null }[] = []
  beforeEach(() => {
    alarms.length = 0
    vi.stubEnv("RELAY_URL", "wss://relay.example.com")
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const ticket = new Headers(init.headers).get("authorization")!
      alarms.push({ url, at: await readWakeTicket(ticket, relayPublicKey()) })
      return new Response(null, { status: 204 })
    })
  })
  afterAll(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })
  const remindersOf = async (who: Device, id: string) =>
    (await noticesOf(who, id)).filter(({ tag }) => tag.startsWith("meeting-"))

  it("comes once, ten minutes before, also to the one who planned it", async () => {
    const id = await anu.do<string>(PLAN, {
      values: meeting({ startsAt: inMinutes(60) }),
      people: [bala.person.id],
    })
    await attendToMeetings()
    expect(await remindersOf(bala, id)).toEqual([])
    await superuser((client) =>
      client.query(
        "update chat_meetings set starts_at = now() + interval '9 minutes' where chat_id = $1",
        [id]
      )
    )
    await attendToMeetings()
    await attendToMeetings()
    for (const who of [anu, bala]) {
      const reminders = await remindersOf(who, id)
      expect(reminders).toHaveLength(1)
      expect(reminders[0].body).toMatch(/^Starts at \d+:\d\d [ap]m$/)
    }
  })

  it("does not come for a cancelled one, and comes anew for one that was moved", async () => {
    const people = [bala.person.id]
    const plan = () => anu.do<string>(PLAN, { values: meeting(), people })
    const [cancelled, moved] = [await plan(), await plan()]
    await anu.do(CANCEL, { id: cancelled })
    const soon = (id: string) =>
      superuser((client) =>
        client.query(
          "update chat_meetings set starts_at = now() + interval '5 minutes' where chat_id = $1",
          [id]
        )
      )
    await Promise.all([soon(cancelled), soon(moved)])
    await attendToMeetings()
    expect(await remindersOf(bala, cancelled)).toEqual([])
    expect(await remindersOf(bala, moved)).toHaveLength(1)
    await anu.do(CHANGE, { id: moved, values: meeting({ startsAt: inMinutes(200) }) })
    await soon(moved)
    await attendToMeetings()
    expect(await remindersOf(bala, moved)).toHaveLength(2)
  })

  it("is asked of the relay once for each start, and again when that failed", async () => {
    const startsAt = inMinutes(90)
    const mine = () =>
      alarms.filter(({ at }) => at === Date.parse(startsAt) - 10 * MINUTE).length
    await anu.do(PLAN, { values: meeting({ startsAt }), people: [bala.person.id] })
    const works = globalThis.fetch
    vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }))
    await attendToMeetings()
    vi.stubGlobal("fetch", works)
    await attendToMeetings()
    expect(mine()).toBe(1)
    expect(alarms[0].url).toBe("https://relay.example.com/wake")
    await attendToMeetings()
    expect(mine()).toBe(1)
  })
})

describe("the alarm clock of the relay", () => {
  const at = Date.now() + 60 * MINUTE
  it("takes only a ticket of the app, made for this", async () => {
    const key = relayPublicKey()
    expect(await readWakeTicket(makeWakeTicket(at), key)).toBe(at)
    expect(await readWakeTicket(makeWakeTicket(Date.now() - 5 * MINUTE), key)).toBeNull()
    const { id } = { id: crypto.randomUUID() }
    expect(await readWakeTicket(makeRelayTicket(id, id), key)).toBeNull()
    expect(await readTicket(makeWakeTicket(at), key)).toBeNull()
    const asked: string[] = []
    const env = {
      APP_URL: "https://app.example.com",
      TICKET_KEY: key,
      ROOMS: null as never,
      VAULTS: null as never,
      CLOCKS: {
        idFromName: (name: string) => name,
        get: (name: string) => ({
          fetch: async () => {
            asked.push(name)
            return new Response(null, { status: 204 })
          },
        }),
      } as never,
    }
    const put = async (authorization: string) =>
      (
        await relay.fetch(
          new Request("https://relay.example.com/wake", {
            method: "PUT",
            headers: { authorization },
          }),
          env
        )
      ).status
    expect(await put("a.b")).toBe(401)
    expect(asked).toEqual([])
    expect(await put(makeWakeTicket(at))).toBe(204)
    expect(asked).toEqual([String(Math.floor(at / MINUTE))])
  })
})
