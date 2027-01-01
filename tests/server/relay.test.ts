import { beforeAll, describe, expect, it, vi } from "vitest"
import relay, { readNote, readTicket } from "../../relay/worker"
import { makeRelayTicket, relayPublicKey } from "@/server/security/relay-ticket"

const ROOM = "01a2a3b1-928d-734d-9f3c-6db59be82a81"
const [ANU, BALA] = [
  "01a2a3b1-928d-734d-9f3c-6db59be82a82",
  "01a2a3b1-928d-734d-9f3c-6db59be82a83",
]
let key: string
beforeAll(() => {
  key = relayPublicKey()
})

describe("a ticket for the relay", () => {
  it("opens one room for one person, for a minute", async () => {
    const ticket = makeRelayTicket(ROOM, ANU)
    expect(await readTicket(ticket, key)).toEqual({ room: ROOM, user: ANU })
    vi.useFakeTimers({ now: Date.now() + 61_000 })
    expect(await readTicket(ticket, key)).toBeNull()
    vi.useRealTimers()
  })
  it("cannot be changed or made by anybody else", async () => {
    const [body, signature] = makeRelayTicket(ROOM, ANU).split(".")
    const asBala = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(body, "base64url").toString()),
        user: BALA,
      })
    ).toString("base64url")
    for (const wrong of [`${asBala}.${signature}`, body, "", "a.b", `${body}.${body}`])
      expect(await readTicket(wrong, key)).toBeNull()
  })
  it("is asked for at the door, together with the right address of the app", async () => {
    const env = {
      APP_URL: "https://app.example.com",
      TICKET_KEY: key,
      ROOMS: null as never,
      CLOCKS: null as never,
      VAULTS: null as never,
    }
    const ask = async (headers: Record<string, string>) =>
      (await relay.fetch(new Request("https://relay.example.com", { headers }), env))
        .status
    const line = { Upgrade: "websocket" }
    expect(await ask({})).toBe(426)
    expect(await ask({ ...line, Origin: "https://evil.example.com" })).toBe(403)
    expect(await ask({ ...line, Origin: env.APP_URL })).toBe(401)
  })
})

const SETUP = `3.${ANU}.${ROOM}.${"A".repeat(400)}`

describe("what passes through the relay", () => {
  it("carries the setup of a call as it is, encrypted", () => {
    const call = { type: "call", chat: ROOM, to: [BALA], sealed: SETUP }
    expect(readNote(JSON.stringify(call))).toEqual(call)
  })
  it("is a few fixed words, never a text", () => {
    expect(
      readNote(JSON.stringify({ type: "news", chat: ROOM, to: [BALA], text: "Hello" }))
    ).toEqual({ type: "news", chat: ROOM, to: [BALA] })
    for (const wrong of [
      "ping?",
      JSON.stringify({ type: "hello", chat: ROOM, to: [BALA] }),
      JSON.stringify({ type: "news", chat: "all", to: [BALA] }),
      JSON.stringify({ type: "news", chat: ROOM, to: ["everybody"] }),
      JSON.stringify({ type: "news", chat: ROOM, to: Array(501).fill(BALA) }),
      new ArrayBuffer(8),
      // A call without its encrypted part, with a readable one, or to many at once.
      JSON.stringify({ type: "call", chat: ROOM, to: [BALA] }),
      JSON.stringify({ type: "call", chat: ROOM, to: [BALA], sealed: "Hello Bala" }),
      JSON.stringify({ type: "call", chat: ROOM, to: [ANU, BALA], sealed: SETUP }),
    ])
      expect(readNote(wrong)).toBeNull()
  })
})
