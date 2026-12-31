/**
 * The relay: a small program on Cloudflare that keeps a line open to every person who has the app
 * on the screen. Through it travels only who is here, who is typing, and that something is new in a
 * chat. Messages themselves never pass, not even encrypted: the app fetches them from its own
 * server, which checks the rights each time.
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
}
type Env = {
  /** The address of the app. Pages of other sites are turned away. */
  APP_URL: string
  TICKET_KEY: string
  ROOMS: {
    idFromName(name: string): unknown
    get(id: unknown, options: object): { fetch(request: Request): Promise<Response> }
  }
}
declare const WebSocketPair: new () => { 0: WebSocket; 1: Line }
declare const WebSocketRequestResponsePair: new (ask: string, answer: string) => unknown

const USER = "x-relay-user"
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** After this the app brings a new ticket, so nobody stays long after leaving the team. */
const LONGEST_VISIT = 60 * 60_000
const MOST_IN_TEN_SECONDS = 60
const MOST_PEOPLE = 500

const relay = {
  async fetch(request: Request, env: Env): Promise<Response> {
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

/** The room and the person, when the server of the app signed it less than a minute ago. */
export async function readTicket(ticket: string, publicKey: string) {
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
    const { room, user, until } = JSON.parse(new TextDecoder().decode(decode(body)))
    if (!ID.test(room) || !ID.test(user) || !(until > Date.now())) return null
    return { room: room as string, user: user as string }
  } catch {
    return null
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
    const text = JSON.stringify({ type: note.type, chat: note.chat, from: guest.user })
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
    const { type, chat, to } = JSON.parse(data) as Record<string, unknown>
    if (type !== "typing" && type !== "news" && type !== "progress") return null
    if (typeof chat !== "string" || !ID.test(chat)) return null
    if (!Array.isArray(to) || to.length > MOST_PEOPLE) return null
    if (!to.every((user): user is string => typeof user === "string" && ID.test(user)))
      return null
    return { type, chat, to }
  } catch {
    return null
  }
}
