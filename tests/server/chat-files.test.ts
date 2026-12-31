import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { authDatabase } from "@/server/db/client"
import { users } from "@/server/db/schema"
import { eraseLeftoverFiles } from "@/server/modules/chat/files.service"
import { relayPublicKey } from "@/server/security/relay-ticket"
import { makePhrase } from "@/shared/chat/crypto"
import { CHAT_SPACE, LARGEST_CHAT_FILE } from "@/shared/chat/files"
import { readFileTicket } from "../../relay/worker"
import {
  createOrganisation,
  join,
  superuser,
  turnOnMfa,
  type TestOrganisation,
} from "./browser"
import { DELETE, Device, OPEN, SEND, START, switchOn } from "./chat-device"

const START_FILE = `mutation($at: PlaceInput!, $chatId: ID!, $bytes: Int!) { startChatFile(at: $at, chatId: $chatId, bytes: $bytes) { id address ticket } }`
const FILE = `query($at: PlaceInput!, $id: ID!) { chatFile(at: $at, id: $id) { id address ticket } }`
const SPACE = `query($at: PlaceInput!) { chatSpace(at: $at) }`
const GROUP = `mutation($at: PlaceInput!, $name: String!, $people: [ID!]!) { createChatGroup(at: $at, name: $name, people: $people) }`
const ADD = `mutation($at: PlaceInput!, $id: ID!, $people: [ID!]!) { addToChatGroup(at: $at, id: $id, people: $people) }`

type Ticket = { id: string; address: string; ticket: string }
let place: TestOrganisation
let owner: Device, anu: Device, bala: Device, chitra: Device
let chat: string
beforeAll(async () => {
  vi.stubEnv("RELAY_URL", "wss://relay.example.com")
  place = await createOrganisation()
  const device = async (role: string, name: string) =>
    new Device(await join(place, role, "chennai", name), place.at)
  owner = new Device(place.owner, place.at)
  anu = await device("Accountant", "Anu")
  bala = await device("Viewer", "Bala")
  chitra = await device("Accountant", "Chitra")
  await switchOn(owner, makePhrase())
  await Promise.all([anu, bala, chitra].map((one) => one.setPin("48201736")))
  chat = await anu.do<string>(START, { personId: bala.person.id })
})
afterAll(() => {
  vi.unstubAllEnvs()
})

const send = async (who: Device, chatId: string, bytes = 5_000) => {
  const file = await who.do<Ticket>(START_FILE, { chatId, bytes })
  const values = { ...(await who.seal(chatId, "A photo")), fileId: file.id }
  await who.do(SEND, { id: chatId, values })
  return file.id
}

describe("a file in a chat", () => {
  it("gets a ticket for its exact size, and is opened by the people of the chat", async () => {
    const { id, address, ticket } = await anu.do<Ticket>(START_FILE, {
      chatId: chat,
      bytes: 5_000,
    })
    expect(address).toBe(`https://relay.example.com/file/${id}`)
    const key = relayPublicKey()
    expect(await readFileTicket(ticket, key)).toEqual({
      action: "put",
      file: id,
      bytes: 5_000,
    })
    // Nobody opens it before it is in a message.
    expect(await bala.codeOf(FILE, { id })).toBe("NOT_FOUND")
    const values = { ...(await anu.seal(chat, "A photo")), fileId: id }
    await anu.do(SEND, { id: chat, values })
    const opened = await bala.do<Ticket>(FILE, { id })
    expect(await readFileTicket(opened.ticket, key)).toMatchObject({
      action: "get",
      file: id,
    })
    expect(await chitra.codeOf(FILE, { id })).toBe("NOT_FOUND")
    expect(await owner.codeOf(FILE, { id })).toBe("NOT_FOUND")
    const other = await createOrganisation()
    expect(await new Device(other.owner, other.at).codeOf(FILE, { id })).toBe("NOT_FOUND")
    // It cannot be tied to a second message, and nobody else can tie it.
    const again = { ...(await bala.seal(chat, "Mine")), fileId: id }
    expect(await bala.codeOf(SEND, { id: chat, values: again })).toBe("NOT_FOUND")
  })

  it("is refused when too large, in a chat of others, or when the space is full", async () => {
    const start = (who: Device, bytes: number) =>
      who.codeOf(START_FILE, { chatId: chat, bytes })
    expect(await start(anu, LARGEST_CHAT_FILE + 29)).toBe("INVALID")
    expect(await start(anu, 28)).toBe("INVALID")
    expect(await start(chitra, 5_000)).toBe("NOT_FOUND")
    const before = await anu.do<number>(SPACE)
    await superuser((client) =>
      client.query("update chat_files set bytes = $1 where chat_id = $2", [
        CHAT_SPACE,
        chat,
      ])
    )
    expect(await start(anu, 5_000)).toBe("CONFLICT")
    await superuser((client) =>
      client.query("update chat_files set bytes = 5000 where chat_id = $1", [chat])
    )
    expect(before).toBe(5_000)
    expect(await start(anu, 5_000)).toBeUndefined()
  })

  it("sent before somebody joined a group stays closed to them", async () => {
    const group = await anu.do<string>(GROUP, { name: "Stock", people: [bala.person.id] })
    const early = await send(anu, group)
    await anu.do(ADD, { id: group, people: [chitra.person.id] })
    const late = await send(anu, group)
    expect(await chitra.codeOf(FILE, { id: early })).toBe("NOT_FOUND")
    expect(await chitra.codeOf(FILE, { id: late })).toBeUndefined()
    expect(await bala.codeOf(FILE, { id: early })).toBeUndefined()
  })

  it("opens for the super admin only after a reason", async () => {
    const id = await send(anu, chat)
    expect(await owner.codeOf(FILE, { id })).toBe("NOT_FOUND")
    await turnOnMfa(owner.person)
    await owner.do(OPEN, { id: chat, reason: "Complaint about a wrong photo" })
    expect(await owner.codeOf(FILE, { id })).toBeUndefined()
  })

  it("is erased from the relay after its message is deleted, or when it was never sent", async () => {
    const id = await send(anu, chat)
    const [message] = (await anu.chat(chat)).messages
    const { id: lost } = await anu.do<Ticket>(START_FILE, { chatId: chat, bytes: 70 })
    const asked: string[] = []
    let status = 500
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (
          address: string,
          { method, headers }: { method: string; headers: { authorization: string } }
        ) => {
          const ticket = await readFileTicket(headers.authorization, relayPublicKey())
          expect(ticket).toMatchObject({ action: "delete" })
          asked.push(`${method} ${address.split("/").at(-1)}`)
          return new Response(null, { status })
        }
      )
    )
    await eraseLeftoverFiles()
    expect(asked).not.toContain(`DELETE ${id}`)
    await anu.do(DELETE, { id: message.id })
    expect(await bala.codeOf(FILE, { id })).toBe("NOT_FOUND")
    // The relay does not answer well at first, so it is tried again.
    await eraseLeftoverFiles()
    status = 204
    await superuser((client) =>
      client.query(
        "update chat_files set created_at = now() - interval '2 days' where id = $1",
        [lost]
      )
    )
    const before = await anu.do<number>(SPACE)
    await eraseLeftoverFiles()
    expect(asked.filter((one) => one === `DELETE ${id}`).length).toBeGreaterThanOrEqual(1)
    expect(asked).toContain(`DELETE ${lost}`)
    expect(await anu.do<number>(SPACE)).toBeLessThanOrEqual(before - 5_070)
    asked.length = 0
    await eraseLeftoverFiles()
    expect(asked).not.toContain(`DELETE ${id}`)
    vi.unstubAllGlobals()
  })

  it("cannot be sent from a shared demo login, or without a relay", async () => {
    await authDatabase()
      .update(users)
      .set({ demo: true })
      .where(eq(users.id, chitra.person.id))
    const mine = await chitra.do<string>(START, { personId: anu.person.id })
    expect(await chitra.codeOf(START_FILE, { chatId: mine, bytes: 5_000 })).toBe(
      "NOT_ALLOWED"
    )
    vi.stubEnv("RELAY_URL", "")
    expect(await anu.codeOf(START_FILE, { chatId: chat, bytes: 5_000 })).toBe(
      "NOT_ALLOWED"
    )
    vi.stubEnv("RELAY_URL", "wss://relay.example.com")
  })
})
