/**
 * The relay: a small program on Cloudflare that keeps a line open to every person who has the app
 * on the screen. Through it travels only who is here, who is typing, and that something is new in a
 * chat. Messages themselves never pass, not even encrypted: the app fetches them from its own
 * server, which checks the rights each time.
 *
 * To start a call, two devices tell each other how to connect. That passes too, encrypted and
 * signed on the devices. The call itself then goes from one to the other, not through here.
 *
 * It is the alarm clock of the app too: on Vercel nothing runs while nobody uses the app, so the
 * relay calls it when the reminder of a meeting is due. The call says nothing.
 *
 * It also keeps the files of the chat, each encrypted on the device that sent it. Their names, types
 * and keys are not here.
 *
 * Each organisation has a room of its own. The ticket to it is signed by the app's server. Here is
 * only the public half of that key, so this program holds no secret.
 */

type Line = WebSocket & {
  serializeAttachment(value: Guest): void
  deserializeAttachment(): Guest
}
type Guest = { user: string; until: number; from: number; count: number }
type State = {
  acceptWebSocket(line: WebSocket, tags: string[]): void
  getWebSockets(tag?: string): Line[]
  setWebSocketAutoResponse(pair: unknown): void
  storage: {
    sql: {
      exec(query: string, ...values: unknown[]): { toArray(): { data: ArrayBuffer }[] }
    }
    transactionSync(work: () => void): void
    deleteAll(): Promise<void>
    setAlarm(at: number): Promise<void>
  }
}
type Rooms = {
  idFromName(name: string): unknown
  get(id: unknown, options: object): { fetch(request: Request): Promise<Response> }
}
type Env = {
  /** The address of the app. Pages of other sites are turned away. */
  APP_URL: string
  TICKET_KEY: string
  ROOMS: Rooms
  VAULTS: Rooms
  CLOCKS: Rooms
}
declare const WebSocketPair: new () => { 0: WebSocket; 1: Line }
declare const WebSocketRequestResponsePair: new (ask: string, answer: string) => unknown

/** Version, key, call and the encrypted part. Nothing here can be read. */
const SEALED = /^\d{1,6}\.[0-9a-f-]{36}\.[0-9a-f-]{36}\.[A-Za-z0-9+/=]{100,22000}$/
const USER = "x-relay-user"
const SIZE = "x-relay-size"
const WAKE = "x-relay-wake"
const PIECE = 1_800_000
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** After this the app brings a new ticket, so nobody stays long after leaving the team. */
const LONGEST_VISIT = 60 * 60_000
const MOST_IN_TEN_SECONDS = 60
const MOST_PEOPLE = 500

const relay = {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith("/file/")) return handleFile(request, env)
    if (pathname === "/wake") return handleWake(request, env)
    if (request.headers.get("Upgrade") !== "websocket")
      return new Response("The relay of Bizora", { status: 426 })
    if (request.headers.get("Origin") !== env.APP_URL)
      return new Response("Not from here", { status: 403 })
    // Sent as a "protocol", because an address with a ticket in it would end up in logs.
    const [, ticket = ""] = (request.headers.get("Sec-WebSocket-Protocol") ?? "")
      .split(",")
      .map((part) => part.trim())
    const guest = await readTicket(ticket, env.TICKET_KEY)
    if (!guest) return new Response("No valid ticket", { status: 401 })
    const headers = new Headers(request.headers)
    headers.set(USER, guest.user)
    const room = env.ROOMS.get(env.ROOMS.idFromName(guest.room), { locationHint: "apac" })
    return room.fetch(new Request(request, { headers }))
  },
}
export default relay

const decode = (text: string) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (letter) =>
    letter.charCodeAt(0)
  )

/** What the ticket says, when the server of the app signed it and it is still good. */
async function readSigned(ticket: string, publicKey: string) {
  try {
    const [body, signature] = ticket.split(".")
    const key = await crypto.subtle.importKey(
      "raw",
      decode(publicKey),
      "Ed25519",
      false,
      ["verify"]
    )
    const signed = new TextEncoder().encode(body)
    if (!(await crypto.subtle.verify("Ed25519", key, decode(signature), signed)))
      return null
    const content = JSON.parse(new TextDecoder().decode(decode(body))) as Record<
      string,
      unknown
    >
    return Number(content.until) > Date.now() ? content : null
  } catch {
    return null
  }
}

/** The room and the person, when the server of the app signed it less than a minute ago. */
export async function readTicket(ticket: string, publicKey: string) {
  const { room, user } = (await readSigned(ticket, publicKey)) ?? {}
  return isId(room) && isId(user) ? { room, user } : null
}

/** What may be done with which file. A ticket for the room is of no use here, nor the other way. */
export async function readFileTicket(ticket: string, publicKey: string) {
  const { action, file, bytes } = (await readSigned(ticket, publicKey)) ?? {}
  return isId(file) && (action === "put" || action === "get" || action === "delete")
    ? { action, file, bytes: Number(bytes) }
    : null
}

const isId = (value: unknown): value is string =>
  typeof value === "string" && ID.test(value)

async function handleFile(request: Request, env: Env): Promise<Response> {
  const allow = {
    "Access-Control-Allow-Origin": env.APP_URL,
    "Access-Control-Allow-Methods": "GET, PUT",
    "Access-Control-Allow-Headers": "authorization",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  }
  const answer = (status: number) => new Response(null, { status, headers: allow })
  if (request.method === "OPTIONS") return answer(204)
  const id = new URL(request.url).pathname.slice("/file/".length)
  const ticket = await readFileTicket(
    request.headers.get("Authorization") ?? "",
    env.TICKET_KEY
  )
  if (!ticket || ticket.file !== id || ticket.action !== request.method.toLowerCase())
    return answer(401)
  const headers = new Headers(request.headers)
  headers.set(SIZE, String(ticket.bytes))
  const vault = env.VAULTS.get(env.VAULTS.idFromName(id), { locationHint: "apac" })
  const reply = await vault.fetch(new Request(request, { headers }))
  const all = new Headers(reply.headers)
  for (const [name, value] of Object.entries(allow)) all.set(name, value)
  return new Response(reply.body, { status: reply.status, headers: all })
}

const LATEST_WAKE = 400 * 86_400_000

/** When to call the app. Only its own server can ask for that. */
export async function readWakeTicket(ticket: string, publicKey: string) {
  const at = Number((await readSigned(ticket, publicKey))?.wake)
  return at > Date.now() - 60_000 && at < Date.now() + LATEST_WAKE ? at : null
}

async function handleWake(request: Request, env: Env): Promise<Response> {
  const at = await readWakeTicket(
    request.headers.get("Authorization") ?? "",
    env.TICKET_KEY
  )
  if (at === null || request.method !== "PUT") return new Response(null, { status: 401 })
  // One for each minute, however many meetings begin then.
  const clock = env.CLOCKS.get(env.CLOCKS.idFromName(String(Math.floor(at / 60_000))), {
    locationHint: "apac",
  })
  const headers = { [WAKE]: String(at) }
  return clock.fetch(new Request(request.url, { method: "PUT", headers }))
}

/** Rings once, calls the app, and is gone. */
export class Clock {
  constructor(
    private readonly state: State,
    private readonly env: Env
  ) {}

  async fetch(request: Request): Promise<Response> {
    await this.state.storage.setAlarm(Number(request.headers.get(WAKE)))
    return new Response(null, { status: 204 })
  }

  async alarm() {
    const reply = await fetch(`${this.env.APP_URL}/api/tick`, { method: "POST" })
    // Thrown, so that Cloudflare tries again a moment later.
    if (!reply.ok) throw new Error(`The app answered ${reply.status}`)
    await this.state.storage.deleteAll()
  }
}

/** One encrypted file, in pieces, because a row can hold two million bytes at most. */
export class Vault {
  constructor(private readonly state: State) {}

  async fetch(request: Request): Promise<Response> {
    if (request.method === "PUT") return this.keep(request)
    if (request.method === "DELETE") {
      await this.state.storage.deleteAll()
      return new Response(null, { status: 204 })
    }
    const pieces = this.pieces()
    if (pieces.length === 0) return new Response(null, { status: 404 })
    return new Response(new Blob(pieces), {
      headers: {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "private, no-store",
      },
    })
  }

  private async keep(request: Request) {
    // Exactly the size that the server of the app counted, and only once.
    const size = Number(request.headers.get(SIZE))
    if (Number(request.headers.get("Content-Length") ?? size) !== size)
      return new Response(null, { status: 413 })
    const content = await request.arrayBuffer()
    if (content.byteLength !== size) return new Response(null, { status: 413 })
    if (this.pieces().length > 0) return new Response(null, { status: 409 })
    const { sql, transactionSync } = this.state.storage
    transactionSync.call(this.state.storage, () => {
      sql.exec(
        "create table if not exists pieces (n integer primary key, data blob not null)"
      )
      for (let at = 0; at < size; at += PIECE)
        sql.exec("insert into pieces (data) values (?)", content.slice(at, at + PIECE))
    })
    return new Response(null, { status: 201 })
  }

  private pieces(): ArrayBuffer[] {
    const { sql } = this.state.storage
    // Asking for a file that is not there must not make anything.
    const known = sql.exec("select 1 as data from sqlite_master where name = 'pieces'")
    if (known.toArray().length === 0) return []
    return sql
      .exec("select data from pieces order by n")
      .toArray()
      .map((row) => row.data)
  }
}

/** One organisation. It sleeps while nobody says anything, and the lines stay open meanwhile. */
export class Room {
  constructor(private readonly state: State) {
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"))
  }

  async fetch(request: Request): Promise<Response> {
    const user = request.headers.get(USER)!
    const isFirst = this.linesOf(user).length === 0
    const pair = new WebSocketPair()
    const line = pair[1]
    this.state.acceptWebSocket(line, [user])
    const now = Date.now()
    line.serializeAttachment({ user, until: now + LONGEST_VISIT, from: now, count: 0 })
    line.send(JSON.stringify({ type: "here", users: this.whoIsHere() }))
    if (isFirst) this.tellOthers(user, { type: "came", user })
    return new Response(null, {
      status: 101,
      webSocket: pair[0],
      headers: { "Sec-WebSocket-Protocol": "bizora" },
    } as ResponseInit)
  }

  webSocketMessage(line: Line, data: string | ArrayBuffer) {
    const guest = line.deserializeAttachment()
    const now = Date.now()
    if (now > guest.until) return line.close(4001, "Bring a new ticket")
    const isNewTurn = now - guest.from > 10_000
    const next = isNewTurn
      ? { ...guest, from: now, count: 1 }
      : { ...guest, count: guest.count + 1 }
    if (next.count > MOST_IN_TEN_SECONDS) return line.close(4008, "Too much at once")
    line.serializeAttachment(next)

    const note = readNote(data)
    if (!note) return
    const { type, chat, sealed } = note
    const text = JSON.stringify({ type, chat, from: guest.user, sealed })
    // Who sent it is added here, so nobody can type in the name of somebody else.
    for (const user of new Set([
      ...note.to,
      ...(note.type === "typing" ? [] : [guest.user]),
    ]))
      for (const other of this.linesOf(user)) if (other !== line) send(other, text)
  }

  webSocketClose(line: Line) {
    this.leave(line)
  }
  webSocketError(line: Line) {
    this.leave(line)
  }

  private leave(line: Line) {
    const { user } = line.deserializeAttachment()
    if (this.linesOf(user).every((other) => other === line))
      this.tellOthers(user, { type: "left", user })
  }
  private linesOf = (user?: string) =>
    this.state
      .getWebSockets(user)
      .filter(
        (line) => line.readyState === 1 && line.deserializeAttachment().until > Date.now()
      )
  private whoIsHere = () => [
    ...new Set(this.linesOf().map((line) => line.deserializeAttachment().user)),
  ]
  private tellOthers(user: string, note: object) {
    const text = JSON.stringify(note)
    for (const line of this.linesOf())
      if (line.deserializeAttachment().user !== user) send(line, text)
  }
}

function send(line: Line, text: string) {
  try {
    line.send(text)
  } catch {
    // It closed at this moment. Its own closing tells the others.
  }
}

/** Only these few words pass. Anything else a page sends is dropped. */
export function readNote(data: string | ArrayBuffer) {
  if (typeof data !== "string" || data.length > 25_000) return null
  try {
    const { type, chat, to, sealed } = JSON.parse(data) as Record<string, unknown>
    if (type !== "typing" && type !== "news" && type !== "progress" && type !== "call")
      return null
    if (typeof chat !== "string" || !ID.test(chat)) return null
    if (!Array.isArray(to) || to.length > MOST_PEOPLE) return null
    if (!to.every((user): user is string => typeof user === "string" && ID.test(user)))
      return null
    // Only the setup of a call carries anything, and only in this form.
    if (type !== "call") return { type, chat, to }
    if (to.length > 1 || typeof sealed !== "string" || !SEALED.test(sealed)) return null
    return { type, chat, to, sealed }
  } catch {
    return null
  }
}
