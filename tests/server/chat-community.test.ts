import { beforeAll, describe, expect, it } from "vitest"
import { eraseOldStatuses } from "@/server/modules/chat/community.service"
import { makePhrase } from "@/shared/chat/crypto"
import {
  asDatabaseUser,
  createOrganisation,
  join,
  superuser,
  type TestOrganisation,
} from "./browser"
import { ALL, Device, READ, SEND, switchOn, UNREAD } from "./chat-device"

const SWITCH = `mutation($at: PlaceInput!, $on: Boolean!) { switchCommunity(at: $at, on: $on) }`
const STATUS = `mutation($at: PlaceInput!) { startStatus(at: $at) }`
const AVAILABLE = `mutation($at: PlaceInput!, $availability: String!, $minutes: Int) { setAvailability(at: $at, availability: $availability, minutes: $minutes) }`
const PEOPLE = `query($at: PlaceInput!) { chatHome(at: $at) { people { id availability availableAgain } } }`
const ADMIN = `mutation($at: PlaceInput!, $id: ID!, $personId: ID!, $isAdmin: Boolean!) { setChatGroupAdmin(at: $at, id: $id, personId: $personId, isAdmin: $isAdmin) }`
const ADD = `mutation($at: PlaceInput!, $id: ID!, $people: [ID!]!) { addToChatGroup(at: $at, id: $id, people: $people) }`
const TAKE = `mutation($at: PlaceInput!, $id: ID!, $personId: ID!) { takeFromChatGroup(at: $at, id: $id, personId: $personId) }`

let place: TestOrganisation
let owner: Device, anu: Device, bala: Device, chitra: Device
let orgId: string
beforeAll(async () => {
  place = await createOrganisation()
  const device = async (branch: string, name: string) =>
    new Device(await join(place, "Viewer", branch, name), place.at)
  owner = new Device(place.owner, place.at)
  anu = await device("chennai", "Anu")
  bala = await device("chennai", "Bala")
  chitra = await device("madurai", "Chitra")
  await switchOn(owner, makePhrase())
  await Promise.all([owner, anu, bala, chitra].map((one) => one.setPin("48201736")))
  await superuser(async (client) => {
    const { rows } = await client.query("select id from organisations where slug = $1", [
      place.slug,
    ])
    orgId = rows[0].id
  })
})
const sync = () =>
  superuser((client) =>
    client.query("update chats set synced_at = null where org_id = $1", [orgId])
  )
const namesOf = async (who: Device) =>
  (await who.home()).chats.map(({ name }) => name).sort()
const find = async (who: Device, name: string) =>
  (await who.home()).chats.find((chat) => chat.name === name)!

describe("the community", () => {
  it("is switched on by the owner, with a group for each branch of more than one", async () => {
    expect((await anu.home()).hasCommunity).toBe(false)
    expect(await anu.codeOf(SWITCH, { on: true })).toBe("NOT_ALLOWED")
    await owner.do(SWITCH, { on: true })
    expect(await namesOf(anu)).toEqual(["Announcements", "Chennai"])
    // Chitra is alone in Madurai, and the owner works in no branch of their own.
    expect(await namesOf(chitra)).toEqual(["Announcements"])
    expect(await namesOf(owner)).toEqual(["Announcements"])
    expect(await find(anu, "Chennai")).toMatchObject({ kind: "place", unread: 0 })
    const other = await createOrganisation()
    expect((await new Device(other.owner, other.at).home()).chats).toEqual([])
  })

  it("lets only the owner write announcements, and whom they choose", async () => {
    const { id } = await find(owner, "Announcements")
    await owner.say(id, "Office closed on Pongal")
    expect(await anu.read(id)).toContain("Office closed on Pongal")
    expect(await anu.do(UNREAD)).toBe(1)
    expect((await anu.chat(id)).mayWrite).toBe(false)
    const values = await anu.seal(id, "Me too")
    expect(await anu.codeOf(SEND, { id, values })).toBe("NOT_ALLOWED")
    // Also not with a query of their own.
    await expect(
      asDatabaseUser(process.env.DATABASE_URL!, async (client) => {
        await client.query("begin")
        await client.query(
          `select set_config('app.user_id', $1, true), set_config('app.org_id', $2, true),
            set_config('app.branch_ids', 'all', true)`,
          [anu.person.id, orgId]
        )
        await client.query(
          `insert into chat_messages (org_id, chat_id, version, sender_id, sender_keys_id, client_id, sealed)
           values ($1, $2, 1, $3, $4, gen_random_uuid(), 'x')`,
          [orgId, id, anu.person.id, anu.keysId]
        )
      })
    ).rejects.toThrow(/row-level security/)

    expect(await anu.codeOf(ADMIN, { id, personId: anu.person.id, isAdmin: true })).toBe(
      "NOT_ALLOWED"
    )
    await owner.do(ADMIN, { id, personId: bala.person.id, isAdmin: true })
    await bala.say(id, "Lunch is at one")
    expect(await chitra.read(id)).toContain("Lunch is at one")
    // Nobody is put in or taken out by hand.
    expect(await owner.codeOf(ADD, { id, people: [anu.person.id] })).toBe("NOT_ALLOWED")
    expect(await owner.codeOf(TAKE, { id, personId: anu.person.id })).toBe("NOT_ALLOWED")
    expect(await anu.codeOf(TAKE, { id, personId: anu.person.id })).toBe("NOT_ALLOWED")
  })

  it("follows who works where, and shows a new person only what comes after", async () => {
    const { id } = await find(anu, "Chennai")
    await anu.say(id, "Chennai only")
    expect(await bala.read(id)).toContain("Chennai only")
    expect(
      await chitra.codeOf(
        `query($at: PlaceInput!, $id: ID!) { chat(at: $at, id: $id) { version } }`,
        { id }
      )
    ).toBe("NOT_FOUND")
    const move = (person: Device, branch: string) =>
      superuser((client) =>
        client.query(
          "update role_assignments set branch_id = $1 where org_id = $2 and user_id = $3",
          [place.branchId(branch), orgId, person.person.id]
        )
      )
    await move(chitra, "chennai")
    await move(bala, "madurai")
    await sync()
    expect(await namesOf(chitra)).toEqual(["Announcements", "Chennai"])
    expect(await namesOf(bala)).toEqual(["Announcements"])
    expect(await find(chitra, "Chennai")).toMatchObject({ isNew: true, unread: 0 })
    await anu.say(id, "Welcome Chitra")
    expect(await chitra.read(id)).toEqual(["Welcome Chitra"])
    expect((await anu.chat(id)).receivers.map(({ userId }) => userId)).not.toContain(
      bala.person.id
    )
  })

  it("goes out of every list when switched off, and comes back", async () => {
    const { id } = await find(anu, "Announcements")
    await owner.do(SWITCH, { on: false })
    expect((await anu.home()).hasCommunity).toBe(false)
    expect(await namesOf(anu)).toEqual([])
    expect(
      await owner.codeOf(SEND, {
        id,
        values: { clientId: crypto.randomUUID(), version: 1, sealed: "A".repeat(200) },
      })
    ).toBe("NOT_FOUND")
    await owner.do(SWITCH, { on: true })
    expect(await find(anu, "Announcements")).toMatchObject({ id, isNew: true })
  })
})

describe("a status", () => {
  it("is seen by the whole team for a day, and never counts as a message", async () => {
    const before = await bala.do<number>(UNREAD)
    const id = await anu.do<string>(STATUS)
    await anu.say(id, "At the Diwali expo")
    expect(await bala.read(id)).toEqual(["At the Diwali expo"])
    const seen = async (who: Device) =>
      (await who.home()).statuses.find(({ personId }) => personId === anu.person.id)
    expect(await seen(bala)).toMatchObject({ chatId: id, posts: 1, unseen: 1 })
    expect(await seen(anu)).toMatchObject({ posts: 1, unseen: 0 })
    expect(await bala.do<number>(UNREAD)).toBe(before)
    expect((await bala.home()).chats.map((chat) => chat.id)).not.toContain(id)
    const [post] = (await bala.chat(id)).messages
    await bala.do(READ, { id, to: post.id })
    expect((await seen(bala))?.unseen).toBe(0)
    // Who has seen it, for the person it belongs to.
    const { members } = await anu.chat(id)
    expect(members.find(({ userId }) => userId === bala.person.id)?.readTo).toBe(post.id)
    // Nobody else writes in it, and everybody gets their own.
    expect(await bala.codeOf(SEND, { id, values: await bala.seal(id, "x") })).toBe(
      "NOT_ALLOWED"
    )
    expect(await bala.do<string>(STATUS)).not.toBe(id)
    expect(await anu.do<string>(STATUS)).toBe(id)
  })

  it("is gone after a day, also for the super admin", async () => {
    const id = await anu.do<string>(STATUS)
    await superuser((client) =>
      client.query(
        "update chat_messages set sent_at = now() - interval '25 hours' where chat_id = $1",
        [id]
      )
    )
    expect((await bala.chat(id)).messages).toEqual([])
    expect((await bala.home()).statuses).toEqual([])
    await eraseOldStatuses()
    await superuser(async (client) => {
      const { rows } = await client.query(
        "select sealed from chat_messages where chat_id = $1",
        [id]
      )
      expect(rows).toEqual([{ sealed: null }])
      // Ordinary messages stay, however old they are.
      const kept = await client.query(
        "select count(*)::int as n from chat_messages g join chats c on c.id = g.chat_id where c.org_id = $1 and c.kind <> 'status' and g.note is null and g.sealed is null",
        [orgId]
      )
      expect(kept.rows[0].n).toBe(0)
    })
    await anu.say(id, "Back in the office")
    expect(await bala.read(id)).toEqual(["Back in the office"])
    const list = await owner.do<{ name: string }[]>(
      ALL.replace("id people", "id name people")
    )
    expect(list.map(({ name }) => name)).toContain("Status of Anu")
  })
})

describe("being busy", () => {
  it("shows to the team, and ends by itself", async () => {
    const seen = async () =>
      (
        await bala.do<{
          people: { id: string; availability: string; availableAgain: string | null }[]
        }>(PEOPLE)
      ).people.find(({ id }) => id === anu.person.id)
    await anu.do(AVAILABLE, { availability: "meeting", minutes: 60 })
    const now = await seen()
    expect(now?.availability).toBe("meeting")
    expect(Date.parse(now!.availableAgain!) - Date.now()).toBeGreaterThan(55 * 60_000)
    await superuser((client) =>
      client.query(
        "update chat_profiles set available_again = now() - interval '1 minute' where user_id = $1",
        [anu.person.id]
      )
    )
    expect(await seen()).toMatchObject({ availability: "", availableAgain: null })
    await anu.do(AVAILABLE, { availability: "away" })
    expect(await seen()).toMatchObject({ availability: "away", availableAgain: null })
    expect(await anu.codeOf(AVAILABLE, { availability: "on the moon" })).toBe("INVALID")
  })
})
