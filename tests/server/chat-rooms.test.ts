import { createHmac } from "node:crypto"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { authDatabase } from "@/server/db/client"
import { users } from "@/server/db/schema"
import { getConfig } from "@/server/config"
import { makePhrase } from "@/shared/chat/crypto"
import { callSources } from "@/shared/relay"
import { createOrganisation, join, superuser, type TestOrganisation } from "./browser"
import { Device, START, switchOn } from "./chat-device"

const GROUP = `mutation($at: PlaceInput!, $name: String!, $people: [ID!]!) { createChatGroup(at: $at, name: $name, people: $people) }`
const TAKE = `mutation($at: PlaceInput!, $id: ID!, $personId: ID!) { takeFromChatGroup(at: $at, id: $id, personId: $personId) }`
const OPEN_ROOM = `mutation($at: PlaceInput!, $chatId: ID!) { startChatRoom(at: $at, chatId: $chatId) { id url ticket } }`
const JOIN = `mutation($at: PlaceInput!, $id: ID!) { joinChatRoom(at: $at, id: $id) { id url ticket } }`
const ROOM = `query($at: PlaceInput!, $chatId: ID!) { chatRoom(at: $at, chatId: $chatId) { id people } }`
const HAS = `query($at: PlaceInput!) { chatHome(at: $at) { hasRooms } }`

type Ticket = { id: string; url: string; ticket: string }
const SECRET = "a-secret-that-exists-only-in-this-test"
let place: TestOrganisation
let owner: Device, anu: Device, bala: Device, chitra: Device
let group: string
beforeAll(async () => {
  Object.assign(getConfig(), {
    LIVEKIT_URL: "wss://test.livekit.cloud",
    LIVEKIT_API_KEY: "APItest",
    LIVEKIT_API_SECRET: SECRET,
  })
  place = await createOrganisation()
  const device = async (name: string) =>
    new Device(await join(place, "Viewer", "chennai", name), place.at)
  owner = new Device(place.owner, place.at)
  anu = await device("Anu")
  bala = await device("Bala")
  chitra = await device("Chitra")
  await switchOn(owner, makePhrase())
  await Promise.all([anu, bala, chitra].map((one) => one.setPin("48201736")))
  group = await anu.do<string>(GROUP, { name: "Diwali sale", people: [bala.person.id] })
})
afterAll(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  Object.assign(getConfig(), {
    LIVEKIT_URL: "",
    LIVEKIT_API_KEY: "",
    LIVEKIT_API_SECRET: "",
  })
})

/** Reads a ticket as LiveKit does, and refuses one with a wrong signature. */
function read(ticket: string) {
  const [head, body, signature] = ticket.split(".")
  const right = createHmac("sha256", SECRET).update(`${head}.${body}`).digest("base64url")
  expect(signature).toBe(right)
  return JSON.parse(Buffer.from(body, "base64url").toString())
}

describe("a group call", () => {
  it("lets in the people of the chat, each for one room and a short time", async () => {
    const started = await anu.do<Ticket>(OPEN_ROOM, { chatId: group })
    const joined = await bala.do<Ticket>(JOIN, { id: started.id })
    expect(joined.url).toBe("wss://test.livekit.cloud")
    const claims = read(joined.ticket)
    expect(claims).toMatchObject({
      iss: "APItest",
      sub: bala.person.id,
      name: "Bala",
      video: { room: started.id, roomJoin: true, canPublishData: false },
    })
    expect(claims.video).not.toHaveProperty("roomAdmin")
    expect(claims.video).not.toHaveProperty("roomRecord")
    expect(claims.exp - Date.now() / 1000).toBeLessThan(11 * 60)

    for (const stranger of [chitra, owner]) {
      expect(await stranger.codeOf(JOIN, { id: started.id })).toBe("NOT_FOUND")
      expect(await stranger.codeOf(OPEN_ROOM, { chatId: group })).toBe("NOT_FOUND")
      expect(await stranger.codeOf(ROOM, { chatId: group })).toBe("NOT_FOUND")
    }
    const other = await createOrganisation()
    const outsider = new Device(other.owner, other.at)
    expect(await outsider.codeOf(JOIN, { id: started.id })).toBe("NOT_FOUND")
  })

  it("is shown while somebody is in it, and is over for good after half a day", async () => {
    const { id } = await anu.do<Ticket>(OPEN_ROOM, { chatId: group })
    let people = 2
    const ask = vi.fn(
      async (address: string, { headers }: { headers: { authorization: string } }) => {
        expect(address).toBe(
          "https://test.livekit.cloud/twirp/livekit.RoomService/ListRooms"
        )
        expect(read(headers.authorization.slice(7)).video).toEqual({ roomList: true })
        return Response.json({ rooms: people ? [{ num_participants: people }] : [] })
      }
    )
    vi.stubGlobal("fetch", ask)
    expect(await bala.do(ROOM, { chatId: group })).toEqual({ id, people: 2 })
    // Asked once for everybody who looks at the same moment.
    expect(await anu.do(ROOM, { chatId: group })).toEqual({ id, people: 2 })
    expect(ask).toHaveBeenCalledTimes(1)
    people = 0
    vi.useFakeTimers({ now: Date.now() + 6_000, toFake: ["Date"] })
    expect(await bala.do(ROOM, { chatId: group })).toBeNull()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    await superuser((client) =>
      client.query(
        "update chat_rooms set started_at = now() - interval '13 hours' where id = $1",
        [id]
      )
    )
    expect(await bala.codeOf(JOIN, { id })).toBe("NOT_FOUND")
  })

  it("closes for somebody who is taken out of the group", async () => {
    const { id } = await anu.do<Ticket>(OPEN_ROOM, { chatId: group })
    await anu.do(TAKE, { id: group, personId: bala.person.id })
    expect(await bala.codeOf(JOIN, { id })).toBe("NOT_FOUND")
  })

  it("is also there for two people, and not for a demo login or without LiveKit", async () => {
    const direct = await anu.do<string>(START, { personId: chitra.person.id })
    const { id } = await anu.do<Ticket>(OPEN_ROOM, { chatId: direct })
    expect(await chitra.codeOf(JOIN, { id })).toBeUndefined()
    await authDatabase()
      .update(users)
      .set({ demo: true })
      .where(eq(users.id, chitra.person.id))
    expect(await chitra.codeOf(JOIN, { id })).toBe("NOT_ALLOWED")
    expect(await chitra.do(HAS)).toEqual({ hasRooms: false })
    expect(await anu.do(HAS)).toEqual({ hasRooms: true })
    Object.assign(getConfig(), { LIVEKIT_API_SECRET: "" })
    expect(await anu.do(HAS)).toEqual({ hasRooms: false })
    expect(await anu.codeOf(OPEN_ROOM, { chatId: direct })).toBe("NOT_ALLOWED")
    Object.assign(getConfig(), { LIVEKIT_API_SECRET: SECRET })
  })

  it("opens the page only for the addresses of LiveKit", () => {
    vi.stubEnv("LIVEKIT_URL", "wss://bizora-ab12.livekit.cloud")
    expect(callSources()).toEqual(["wss://*.livekit.cloud", "https://*.livekit.cloud"])
    vi.stubEnv("LIVEKIT_URL", "wss://calls.example.com")
    expect(callSources()).toEqual([
      "wss://calls.example.com",
      "https://calls.example.com",
    ])
    for (const bad of ["", "https://x; script-src *", "wss://a b"]) {
      vi.stubEnv("LIVEKIT_URL", bad)
      expect(callSources()).toEqual([])
    }
  })
})
