import "server-only"
import { isServerless } from "../config"
import { AppError } from "../errors"
import { sha256 } from "./crypto"
import { requireRedis } from "./redis"

const MINUTE = 60
const HOUR = 60 * MINUTE

/** At most `limit` tries in each `seconds`, counted across every copy of the app. */
const LIMITS = {
  // A whole office shares one address, so limits for each address leave room for a hundred people
  // who start work at the same time. The strict ones are for each person and each email.
  requestIp: { limit: 6_000, seconds: MINUTE },
  requestUser: { limit: 600, seconds: MINUTE },
  signInIp: { limit: 300, seconds: 15 * MINUTE },
  passwordForEmail: { limit: 10, seconds: 15 * MINUTE },
  codeSendIp: { limit: 200, seconds: HOUR },
  codeSendEmail: { limit: 5, seconds: HOUR },
  codeResend: { limit: 1, seconds: MINUTE },
  secondStepUser: { limit: 10, seconds: 15 * MINUTE },
  fileUser: { limit: 300, seconds: HOUR },
  inviteUser: { limit: 50, seconds: HOUR },
  // A chat PIN may be short. The backup it opens is only handed out after a right one.
  chatDevice: { limit: 30, seconds: HOUR },
  chatPin: { limit: 10, seconds: HOUR },
  // Rings a phone that is locked.
  chatCall: { limit: 30, seconds: HOUR },
  chatReport: { limit: 20, seconds: HOUR },
  chatFile: { limit: 120, seconds: HOUR },
  chatSend: { limit: 60, seconds: MINUTE },
  apiKey: { limit: 600, seconds: MINUTE },
  // So that the app cannot be used to send mail to crowds.
  paperEmailOrg: { limit: 200, seconds: 24 * HOUR },
} as const

export type LimitName = keyof typeof LIMITS

function waitText(seconds: number): string {
  if (seconds <= 90) return `${Math.max(1, seconds)} seconds`
  return `${Math.ceil(seconds / 60)} minutes`
}

const tooMany = (wait: number) =>
  new AppError(
    "TOO_MANY_REQUESTS",
    `Too many tries. Wait ${waitText(wait)} and try again.`
  )

/**
 * These are counted with every request. On Vercel each copy counts them for itself, because the free
 * Redis would be used up otherwise. Tries of passwords and codes are always counted together.
 */
const EVERY_REQUEST: ReadonlySet<LimitName> = new Set([
  "requestIp",
  "requestUser",
  "chatSend",
  "apiKey",
])
const counts = new Map<string, { count: number; until: number }>()

function limitHere(key: string, limit: number, seconds: number) {
  const now = Date.now()
  if (counts.size > 10_000)
    for (const [old, { until }] of counts) if (until <= now) counts.delete(old)
  const known = counts.get(key)
  const entry =
    known && known.until > now ? known : { count: 0, until: now + seconds * 1000 }
  entry.count += 1
  counts.set(key, entry)
  if (entry.count > limit) throw tooMany(Math.ceil((entry.until - now) / 1000))
}

const nameOf = (name: LimitName, subject: string) =>
  `limit:${name}:${sha256(subject).toString("base64url")}`

/** After a right answer, so that only wrong ones count. */
export const forgetTries = (name: LimitName, subject: string) =>
  requireRedis(async (redis) => {
    await redis.del(nameOf(name, subject))
  })

/** Counts this try, and refuses it when there were too many. */
export async function limitRate(name: LimitName, subject: string): Promise<void> {
  const { limit, seconds } = LIMITS[name]
  if (isServerless() && EVERY_REQUEST.has(name))
    return limitHere(`${name}:${subject}`, limit, seconds)
  // Hashed, so Redis does not hold a list of email addresses.
  const key = nameOf(name, subject)
  await requireRedis(async (redis) => {
    // The first command sets the end time once, so steady tries cannot push it back.
    const results = await redis
      .multi()
      .set(key, 0, "EX", seconds, "NX")
      .incr(key)
      .ttl(key)
      .exec()
    const count = Number(results?.[1]?.[1])
    if (!Number.isInteger(count)) throw new Error("Redis did not count")
    if (count > limit) throw tooMany(Number(results?.[2]?.[1]))
  })
}
