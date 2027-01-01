import { DatabaseSync } from "node:sqlite"
import { beforeAll, describe, expect, it, vi } from "vitest"
import relay, { readFileTicket, readTicket, Vault } from "../../relay/worker"
import {
  makeFileTicket,
  makeRelayTicket,
  relayPublicKey,
} from "@/server/security/relay-ticket"

const FILE = "01a2a3b1-928d-734d-9f3c-6db59be82a81"
const OTHER = "01a2a3b1-928d-734d-9f3c-6db59be82a82"
const APP = "https://app.example.com"

/** The vault of one file, with a real SQLite behind it as on Cloudflare. */
function newVault() {
  let database = new DatabaseSync(":memory:")
  const exec = (query: string, ...values: unknown[]) => {
    const rows = database
      .prepare(query)
      .all(...values.map((value) => new Uint8Array(value as ArrayBuffer))) as {
      data: Uint8Array<ArrayBuffer> | number
    }[]
    return {
      toArray: () =>
        rows.map(({ data }) => ({
          data: typeof data === "number" ? data : data.slice().buffer,
        })),
    }
  }
  return new Vault({
    storage: {
      sql: { exec },
      transactionSync: (work: () => void) => work(),
      deleteAll: async () => {
        database = new DatabaseSync(":memory:")
      },
    },
  } as never)
}

let key: string
const vaults = new Map<string, Vault>()
beforeAll(() => {
  key = relayPublicKey()
})
const ask = (method: string, ticket: string, body?: Uint8Array<ArrayBuffer>, id = FILE) =>
  relay.fetch(
    new Request(`https://relay.example.com/file/${id}`, {
      method,
      headers: { authorization: ticket, origin: APP },
      body,
    }),
    {
      APP_URL: APP,
      TICKET_KEY: key,
      ROOMS: null as never,
      CLOCKS: null as never,
      VAULTS: {
        idFromName: (name) => name,
        get: (name) => {
          const id = name as string
          if (!vaults.has(id)) vaults.set(id, newVault())
          return vaults.get(id)!
        },
      },
    }
  )

describe("the files on the relay", () => {
  it("come back exactly as they were put, also large ones, and go when erased", async () => {
    const content = new Uint8Array(5_000_000).map((_, index) => index % 251)
    const put = makeFileTicket("put", FILE, content.length)
    expect((await ask("GET", makeFileTicket("get", FILE))).status).toBe(404)
    expect((await ask("PUT", put, content)).status).toBe(201)
    // The ticket is still good, but a file is written once.
    expect((await ask("PUT", put, new Uint8Array(content.length))).status).toBe(409)
    const reply = await ask("GET", makeFileTicket("get", FILE))
    expect(reply.headers.get("access-control-allow-origin")).toBe(APP)
    expect(Buffer.from(await reply.arrayBuffer()).equals(Buffer.from(content))).toBe(true)
    expect((await ask("DELETE", makeFileTicket("delete", FILE))).status).toBe(204)
    expect((await ask("GET", makeFileTicket("get", FILE))).status).toBe(404)
  })

  it("need a ticket for exactly this file, this action and this size", async () => {
    const small = new Uint8Array(100)
    const larger = new Uint8Array(101)
    expect((await ask("PUT", makeFileTicket("put", FILE, 100), larger)).status).toBe(413)
    for (const ticket of [
      makeFileTicket("get", FILE),
      makeFileTicket("put", OTHER, 100),
      makeRelayTicket(FILE, OTHER),
      "",
    ])
      expect((await ask("PUT", ticket, small)).status).toBe(401)
    expect(await readTicket(makeFileTicket("get", FILE), key)).toBeNull()
    const old = makeFileTicket("get", FILE)
    vi.useFakeTimers({ now: Date.now() + 6 * 60_000 })
    expect(await readFileTicket(old, key)).toBeNull()
    vi.useRealTimers()
  })
})
