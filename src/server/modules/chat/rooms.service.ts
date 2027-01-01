import "server-only"
import { createHmac } from "node:crypto"
import { and, desc, eq, gt, sql } from "drizzle-orm"
import { getConfig } from "../../config"
import { chatRooms } from "../../db/schema"
import { AppError, notFound } from "../../errors"
import { limitRate } from "../../security/rate-limit"
import { refuseDemo } from "../access/demo"
import type { Workspace } from "../access/workspace"
import { findChat, needMayWrite, orgOf } from "./chat.service"

/**
 * Calls of several people. LiveKit passes sound and pictures on, encrypted on the devices with a key
 * that travels inside a message of the chat. Our server only says who may come in.
 */

/** After this a room is history, whatever is still in it. */
const ROOM_HOURS = 12
/** Only for coming in. Who is in stays in. */
const TICKET_SECONDS = 10 * 60
export const MOST_IN_ROOM = 50

export const hasRooms = () => {
  const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = getConfig()
  return LIVEKIT_URL !== "" && LIVEKIT_API_KEY !== "" && LIVEKIT_API_SECRET !== ""
}

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url")

/** A ticket as LiveKit reads it: a JSON Web Token, signed with our secret. */
export function signForLiveKit(claims: object, seconds: number): string {
  const { LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = getConfig()
  const now = Math.floor(Date.now() / 1000)
  const body = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({
    ...claims,
    iss: LIVEKIT_API_KEY,
    nbf: now - 10,
    exp: now + seconds,
  })}`
  const signature = createHmac("sha256", LIVEKIT_API_SECRET)
    .update(body)
    .digest("base64url")
  return `${body}.${signature}`
}

function ticketFor({ access }: Workspace, id: string) {
  const { user } = access
  return {
    id,
    url: getConfig().LIVEKIT_URL,
    ticket: signForLiveKit(
      {
        sub: user.id,
        name: user.name,
        video: {
          room: id,
          roomJoin: true,
          canPublish: true,
          canSubscribe: true,
          // Only sound and pictures. Everything written goes through the chat.
          canPublishData: false,
          canUpdateOwnMetadata: false,
        },
        roomConfig: {
          maxParticipants: MOST_IN_ROOM,
          emptyTimeout: 60,
          departureTimeout: 20,
        },
      },
      TICKET_SECONDS
    ),
  }
}

function mayCall({ access }: Workspace) {
  refuseDemo(access.user, "make calls")
  if (!hasRooms())
    throw new AppError("NOT_ALLOWED", "Calls of several people are not set up here.")
}

export async function startRoom(workspace: Workspace, chatId: string) {
  mayCall(workspace)
  await limitRate("chatCall", workspace.access.user.id)
  const { kind } = await findChat(workspace, chatId)
  if (kind === "status") throw notFound("The chat")
  await needMayWrite(workspace, chatId)
  const [{ id }] = await workspace.tx
    .insert(chatRooms)
    .values({ orgId: orgOf(workspace), chatId, startedBy: workspace.access.user.id })
    .returning({ id: chatRooms.id })
  return ticketFor(workspace, id)
}

const isRecent = gt(
  chatRooms.startedAt,
  sql`now() - make_interval(hours => ${ROOM_HOURS})`
)

/** PostgreSQL shows only the rooms of the person's own chats. */
export async function joinRoom(workspace: Workspace, id: string) {
  mayCall(workspace)
  const [room] = await workspace.tx
    .select({ chatId: chatRooms.chatId })
    .from(chatRooms)
    .where(and(eq(chatRooms.id, id), isRecent))
  if (!room) throw notFound("The call")
  await findChat(workspace, room.chatId)
  return ticketFor(workspace, id)
}

/** The newest call of the chat, as long as somebody is in it. */
export async function findRoom(workspace: Workspace, chatId: string) {
  if (!hasRooms()) return null
  await findChat(workspace, chatId)
  const [room] = await workspace.tx
    .select({ id: chatRooms.id })
    .from(chatRooms)
    .where(and(eq(chatRooms.chatId, chatId), isRecent))
    .orderBy(desc(chatRooms.id))
    .limit(1)
  if (!room) return null
  const people = await countPeople(room.id)
  return people > 0 ? { id: room.id, people } : null
}

const counted = new Map<string, { at: number; people: Promise<number> }>()
const COUNT_LASTS = 5_000

/** Many may look at the same chat, so the answer is kept for a moment. */
function countPeople(id: string): Promise<number> {
  const known = counted.get(id)
  if (known && Date.now() - known.at < COUNT_LASTS) return known.people
  for (const [old, { at }] of counted)
    if (Date.now() - at > COUNT_LASTS) counted.delete(old)
  const people = askLiveKit(id).catch(() => 0)
  counted.set(id, { at: Date.now(), people })
  return people
}

async function askLiveKit(id: string): Promise<number> {
  const address = getConfig().LIVEKIT_URL.replace(/^ws/, "http")
  const reply = await fetch(`${address}/twirp/livekit.RoomService/ListRooms`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${signForLiveKit({ video: { roomList: true } }, 60)}`,
    },
    body: JSON.stringify({ names: [id] }),
    signal: AbortSignal.timeout(3_000),
  })
  if (!reply.ok) return 0
  const { rooms = [] } = (await reply.json()) as {
    rooms?: { num_participants?: number; numParticipants?: number }[]
  }
  return rooms[0]?.num_participants ?? rooms[0]?.numParticipants ?? 0
}
