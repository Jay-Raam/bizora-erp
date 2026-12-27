import "server-only"
import { and, desc, eq, gt, isNull, ne, sql } from "drizzle-orm"
import { authDatabase } from "../db/client"
import { sessions } from "../db/schema"
import { logger } from "../logger"
import { randomToken, sha256 } from "./crypto"
import { getRedis } from "./redis"

const MINUTE = 60_000
export const SESSION_IDLE = 2 * 60 * MINUTE
export const SESSION_MAX = 12 * 60 * MINUTE
/** How long after proving who they are a person may do sensitive things. */
export const PROOF_LASTS = 10 * MINUTE

/** Redis keeps a copy this long, then PostgreSQL is asked again. */
const CACHE_SECONDS = 60
/** Longer than the cache, so a slow reader cannot bring back an ended session. */
const ENDED_SECONDS = 5 * 60
const ENDED = "ended"

export type Client = { ip: string | null; userAgent: string | null }

export type Session = {
  id: string
  userId: string
  mfaAt: number | null
  provedAt: number
}

const cacheKey = (tokenHash: Buffer) => `session:${tokenHash.toString("base64url")}`

/** Returns the token for the cookie. Only its hash is stored. */
export async function startSession(
  userId: string,
  usedMfa: boolean,
  client: Client
): Promise<string> {
  const token = randomToken()
  const now = new Date()
  await authDatabase()
    .insert(sessions)
    .values({
      tokenHash: sha256(token),
      userId,
      expiresAt: new Date(now.getTime() + SESSION_MAX),
      mfaAt: usedMfa ? now : null,
      ip: client.ip,
      userAgent: client.userAgent?.slice(0, 300),
    })
  return token
}

export async function findSession(token: string): Promise<Session | null> {
  const tokenHash = sha256(token)
  const key = cacheKey(tokenHash)

  const cached = await readCache(key)
  if (cached === ENDED) return null
  if (cached) return JSON.parse(cached) as Session

  // One statement checks and renews, so an ended session can never be renewed.
  const [row] = await authDatabase()
    .update(sessions)
    .set({ lastSeenAt: sql`now()` })
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, sql`now()`),
        gt(sessions.lastSeenAt, sql`now() - ${`${SESSION_IDLE} milliseconds`}::interval`)
      )
    )
    .returning()
  if (!row) return null

  const session: Session = {
    id: row.id,
    userId: row.userId,
    mfaAt: row.mfaAt?.getTime() ?? null,
    provedAt: row.provedAt.getTime(),
  }
  const secondsLeft = Math.floor((row.expiresAt.getTime() - Date.now()) / 1000)
  if (secondsLeft > 0)
    await writeCache(key, session, Math.min(CACHE_SECONDS, secondsLeft))
  return session
}

/** Records that the person just proved who they are, with their password or authenticator app. */
export async function markProved(sessionId: string, usedMfa: boolean) {
  const [row] = await authDatabase()
    .update(sessions)
    .set({ provedAt: sql`now()`, ...(usedMfa && { mfaAt: sql`now()` }) })
    .where(eq(sessions.id, sessionId))
    .returning({ tokenHash: sessions.tokenHash })
  if (row) await clearCache(cacheKey(row.tokenHash))
}

export const provedRecently = (session: Session) =>
  Date.now() - session.provedAt < PROOF_LASTS

export async function endSession(userId: string, sessionId: string): Promise<boolean> {
  return (await end(and(eq(sessions.userId, userId), eq(sessions.id, sessionId)))) > 0
}

export async function endAllSessions(userId: string, exceptId?: string): Promise<number> {
  return end(
    and(eq(sessions.userId, userId), exceptId ? ne(sessions.id, exceptId) : undefined)
  )
}

async function end(which: ReturnType<typeof and>): Promise<number> {
  const rows = await authDatabase()
    .update(sessions)
    .set({ revokedAt: sql`now()` })
    .where(and(which, isNull(sessions.revokedAt)))
    .returning({ tokenHash: sessions.tokenHash })
  await Promise.all(rows.map((row) => markEnded(cacheKey(row.tokenHash))))
  return rows.length
}

export async function listSessions(userId: string) {
  return authDatabase()
    .select({
      id: sessions.id,
      createdAt: sessions.createdAt,
      lastSeenAt: sessions.lastSeenAt,
      ip: sessions.ip,
      userAgent: sessions.userAgent,
    })
    .from(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, sql`now()`),
        gt(sessions.lastSeenAt, sql`now() - ${`${SESSION_IDLE} milliseconds`}::interval`)
      )
    )
    .orderBy(desc(sessions.lastSeenAt))
    .limit(50)
}

// Redis only makes sessions faster. When it is down, PostgreSQL answers alone.

async function readCache(key: string): Promise<string | null> {
  return quietly(async () => (await getRedis()).get(key))
}
async function writeCache(key: string, session: Session, seconds: number) {
  // NX keeps an "ended" mark in place if the session was ended while we were reading it.
  await quietly(async () =>
    (await getRedis()).set(key, JSON.stringify(session), "EX", seconds, "NX")
  )
}
async function clearCache(key: string) {
  await quietly(async () => (await getRedis()).del(key))
}
async function markEnded(key: string) {
  await quietly(async () => (await getRedis()).set(key, ENDED, "EX", ENDED_SECONDS))
}

async function quietly<Result>(work: () => Promise<Result>): Promise<Result | null> {
  try {
    return await work()
  } catch (error) {
    logger.warn({ err: error }, "Session cache is not answering")
    return null
  }
}
