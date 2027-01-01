import { readFileSync } from "node:fs"
import {
  buildSchema,
  getNamedType,
  isInputObjectType,
  type GraphQLField,
  type GraphQLInputType,
} from "graphql"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { getConfig } from "@/server/config"
import { createOrganisation, join, superuser } from "./browser"
import { CHAT, Device, START, switchOn, type Chat } from "./chat-device"

/**
 * Chat, calls, files and meetings stay inside one company. docs/COMMUNICATION-RULES.md says why
 * that matters. Somebody of another company tries everything here, with the real IDs.
 */

const api = buildSchema(readFileSync("src/graphql/generated/schema.graphql", "utf8"))
type Field = GraphQLField<unknown, unknown>
const takesId = (type: GraphQLInputType) => getNamedType(type).name === "ID"
const fields: [string, Field][] = [
  ...Object.values(api.getQueryType()!.getFields()).map((f): [string, Field] => [
    "query",
    f,
  ]),
  ...Object.values(api.getMutationType()!.getFields()).map((f): [string, Field] => [
    "mutation",
    f,
  ]),
]
/** Everything about the chat that is told which chat, message, file, call, meeting or person. */
const actions = fields.filter(
  ([, { name, args }]) =>
    /chat|meeting/i.test(name) &&
    args.some(({ name: arg, type }) => arg !== "before" && takesId(type))
)
/** About the person's own devices, which chat.test.ts looks at. */
const OWN_DEVICES = ["chatKeys", "shareChatKeys"]

/** Asks for the smallest part of the answer. */
function askFor([kind, field]: [string, Field]) {
  const given = field.args.map(({ name, type }) => `$${name}: ${type}`).join(", ")
  const passed = field.args.map(({ name }) => `${name}: $${name}`).join(", ")
  const type = getNamedType(field.type)
  const parts = "getFields" in type ? " { __typename }" : ""
  return `${kind}(${given}) { ${field.name}(${passed})${parts} }`
}

const sealed = "A".repeat(300)
const inTwoHours = () => new Date(Date.now() + 2 * 3_600_000).toISOString()
const meeting = { title: "Prices", startsAt: inTwoHours(), minutes: 30, isOpen: true }

let anu: Device, bala: Device, outsider: Device, theirOwner: Device
let direct: string, group: string, planned: string
let room: string, file: string, message: string

beforeAll(async () => {
  vi.stubEnv("RELAY_URL", "wss://relay.example.com")
  Object.assign(getConfig(), {
    LIVEKIT_URL: "wss://test.livekit.cloud",
    LIVEKIT_API_KEY: "APItest",
    LIVEKIT_API_SECRET: "a-secret-that-exists-only-in-this-test",
  })
  const [place, other] = [
    await createOrganisation(),
    await createOrganisation("Other Mills"),
  ]
  const member = async (of: typeof place, name: string) => {
    const device = new Device(await join(of, "Viewer", "chennai", name), of.at)
    await device.start()
    return device
  }
  await switchOn(new Device(place.owner, place.at))
  theirOwner = new Device(other.owner, other.at)
  await switchOn(theirOwner)
  anu = await member(place, "Anu")
  bala = await member(place, "Bala")
  outsider = await member(other, "Omar")

  const make = <Value>(name: string, variables: object) =>
    anu.do<Value>(askFor(actions.find(([, field]) => field.name === name)!), variables)
  direct = await anu.do<string>(START, { personId: bala.person.id })
  await anu.say(direct, "Only for us")
  message = (await anu.do<Chat>(CHAT, { id: direct })).messages[0].id
  group = await make("createChatGroup", { name: "Diwali", people: [bala.person.id] })
  planned = await make("planMeeting", { values: meeting, people: [bala.person.id] })
  const withId = (name: string, variables: string, passed: string) =>
    `mutation($at: PlaceInput!, ${variables}) { ${name}(at: $at, ${passed}) { id } }`
  room = (
    await anu.do<{ id: string }>(
      withId("startChatRoom", "$chatId: ID!", "chatId: $chatId"),
      {
        chatId: direct,
      }
    )
  ).id
  file = (
    await anu.do<{ id: string }>(
      withId(
        "startChatFile",
        "$chatId: ID!, $bytes: Int!",
        "chatId: $chatId, bytes: $bytes"
      ),
      { chatId: direct, bytes: 1000 }
    )
  ).id
})
afterAll(() => {
  vi.unstubAllEnvs()
  Object.assign(getConfig(), {
    LIVEKIT_URL: "",
    LIVEKIT_API_KEY: "",
    LIVEKIT_API_SECRET: "",
  })
})

/** What to send for each action. One that is missing here fails the first test. */
const tries = (who: Device): Record<string, object> => {
  const person = bala.person.id
  const { keysId } = who
  return {
    chat: { id: direct },
    chatFile: { id: file },
    chatRoom: { chatId: direct },
    openedChat: { id: direct },
    meetingInvitation: { id: planned },
    startChat: { personId: person },
    startChatFile: { chatId: direct, bytes: 1000 },
    startChatRoom: { chatId: direct },
    joinChatRoom: { id: room },
    createChatGroup: { name: "Mixed", people: [person] },
    addToChatGroup: { id: group, people: [outsider.person.id] },
    takeFromChatGroup: { id: group, personId: person },
    renameChatGroup: { id: group, name: "Mine now" },
    setChatGroupAdmin: { id: group, personId: person, isAdmin: true },
    planMeeting: { values: meeting, people: [person] },
    changeMeeting: { id: planned, values: { ...meeting, title: "Mine now" } },
    cancelMeeting: { id: planned },
    joinMeeting: { id: planned },
    arrangeChat: { id: direct, pinned: true, muted: false, locked: false },
    markChatRead: { id: direct, to: message },
    deleteChatMessage: { id: message },
    editChatMessage: { id: message, values: { keysId, version: 1, sealed } },
    reactToChatMessage: { id: message, values: { keysId, version: 1, sealed } },
    sendChatMessage: {
      id: direct,
      values: { keysId, clientId: crypto.randomUUID(), version: 1, sealed },
    },
    saveChatKey: {
      id: direct,
      values: {
        keysId,
        version: 2,
        copies: [{ keysId, sealed }],
        adminKeyId: crypto.randomUUID(),
        adminSealed: sealed,
      },
    },
    reportChatMessage: { id: message, reason: "other" },
    finishChatReport: { id: message },
    stopChatWriting: { personId: person, days: 1 },
    openChatAsAdmin: { id: direct, reason: "Only to see what happens" },
  }
}
/** Here it is the person who is refused, because they are of the other company. */
const WITH_PEOPLE = ["createChatGroup", "planMeeting"]
const RING = `mutation($at: PlaceInput!, $id: ID!, $video: Boolean!) { ringPerson(at: $at, id: $id, video: $video) }`

/** How everything stands, to see that nothing changed. */
async function stateOfChats() {
  let state = ""
  await superuser(async (client) => {
    const { rows } = await client.query(
      `select c.id, c.name, c.last_message_id,
         (select json_agg(m order by m.user_id) from chat_members m where m.chat_id = c.id) as members,
         (select json_agg(g order by g.id) from chat_messages g where g.chat_id = c.id) as messages,
         (select json_agg(t) from chat_meetings t where t.chat_id = c.id) as meetings
       from chats c where c.id = any($1) order by c.id`,
      [[direct, group, planned]]
    )
    expect(rows).toHaveLength(3)
    state = JSON.stringify(rows)
  })
  return state
}

describe("somebody of another company", () => {
  it("is tried with every action of the chat there is", () => {
    const names = actions.map(([, { name }]) => name)
    expect(names.filter((name) => !OWN_DEVICES.includes(name)).toSorted()).toEqual(
      Object.keys(tries(outsider)).toSorted()
    )
    // Hidden inside values, an ID would be missed above.
    const hidden = Object.values(api.getTypeMap())
      .filter(isInputObjectType)
      .filter(({ name }) => /Meeting/.test(name))
      .flatMap((type) =>
        Object.values(type.getFields()).filter(({ type: t }) => takesId(t))
      )
    expect(hidden).toEqual([])
  })

  it("reaches no chat, file, call or meeting, from their own company or from this one", async () => {
    const before = await stateOfChats()
    const got: string[] = []
    for (const who of [outsider, theirOwner])
      for (const at of [who.at, anu.at])
        for (const [name, variables] of [
          ...Object.entries(tries(who)),
          ["ringPerson", null] as const,
        ]) {
          const query =
            variables === null
              ? RING
              : askFor(actions.find(([, field]) => field.name === name)!)
          const code = await who.codeOf(query, {
            ...(variables ?? { id: direct, video: false }),
            at,
          })
          const refused = ["NOT_FOUND", "NOT_ALLOWED"]
          if (WITH_PEOPLE.includes(name)) refused.push("CONFLICT")
          if (!refused.includes(code ?? "")) got.push(`${name}: ${code ?? "worked"}`)
        }
    expect(got).toEqual([])
    expect(await stateOfChats()).toBe(before)
  })

  it("cannot be added to a group or a meeting by somebody inside", async () => {
    const people = [outsider.person.id]
    const ask = (name: string, variables: object) =>
      anu.codeOf(askFor(actions.find(([, field]) => field.name === name)!), variables)
    expect(await ask("startChat", { personId: people[0] })).toBe("NOT_FOUND")
    expect(await ask("addToChatGroup", { id: group, people })).toBe("CONFLICT")
    expect(await ask("addToChatGroup", { id: planned, people })).toBe("CONFLICT")
    expect(await ask("createChatGroup", { name: "Mixed", people })).toBe("CONFLICT")
    expect(await ask("planMeeting", { values: meeting, people })).toBe("CONFLICT")
  })

  it("while somebody inside comes in with the same IDs", async () => {
    const ask = (name: string, variables: object) =>
      bala.codeOf(askFor(actions.find(([, field]) => field.name === name)!), variables)
    expect(await ask("chat", { id: direct })).toBeUndefined()
    expect(await ask("joinChatRoom", { id: room })).toBeUndefined()
    expect(await ask("meetingInvitation", { id: planned })).toBeUndefined()
  })
})
