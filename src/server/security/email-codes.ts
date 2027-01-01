import "server-only"
import { AppError } from "../errors"
import {
  decrypt,
  encrypt,
  hashCode,
  isSame,
  randomSixDigits,
  randomToken,
  sha256,
} from "./crypto"
import { limitRate } from "./rate-limit"
import { requireRedis } from "./redis"

export const CODE_LASTS_SECONDS = 10 * 60
const MAX_WRONG_TRIES = 5

/** A code for one job never works for another. */
export type CodePurpose = "sign-in" | "register" | "reset-password" | "prove"

type StoredCode = { hash: string; email: string; sealed: string | null }

const codeKey = (purpose: CodePurpose, challenge: string) =>
  `code:${purpose}:${sha256(challenge).toString("base64url")}`
const latestKey = (purpose: CodePurpose, email: string) =>
  `code-latest:${purpose}:${sha256(email).toString("base64url")}`

export const wrongCode = () =>
  new AppError(
    "INVALID",
    "That code is wrong or has expired. Check it, or ask for a new one.",
    "code"
  )

/**
 * Makes a code for an email address. The challenge goes into a cookie, so the code
 * works only in the browser that asked. `data` is kept encrypted until the code is used.
 */
export async function createEmailCode(
  purpose: CodePurpose,
  email: string,
  ip: string,
  data?: object
): Promise<{ challenge: string; code: string }> {
  await limitRate("codeSendIp", ip)
  await limitRate("codeResend", `${purpose}:${email}`)
  await limitRate("codeSendEmail", `${purpose}:${email}`)

  const challenge = randomToken()
  const code = randomSixDigits()
  const key = codeKey(purpose, challenge)
  const stored: StoredCode = {
    hash: hashCode(code, `${purpose}:${challenge}`).toString("base64"),
    email,
    sealed: data ? encrypt(JSON.stringify(data), key).toString("base64") : null,
  }
  await requireRedis(async (redis) => {
    // The newest code replaces the one before it.
    const latest = latestKey(purpose, email)
    const previous = await redis.get(latest)
    if (previous) await redis.del(previous)
    await redis.set(key, JSON.stringify(stored), "EX", CODE_LASTS_SECONDS)
    await redis.set(latest, key, "EX", CODE_LASTS_SECONDS)
  })
  return { challenge, code }
}

/** Checks a code and uses it up. Two requests with the same code cannot both succeed. */
export async function redeemEmailCode<Data = undefined>(
  purpose: CodePurpose,
  challenge: string | undefined,
  code: string
): Promise<{ email: string; data: Data }> {
  if (!challenge) throw wrongCode()
  const key = codeKey(purpose, challenge)

  return requireRedis(async (redis) => {
    const raw = await redis.get(key)
    if (!raw) throw wrongCode()

    // Counted before checking, so many tries at the same moment are all counted.
    const triesKey = `${key}:tries`
    const tries = await redis.incr(triesKey)
    await redis.expire(triesKey, CODE_LASTS_SECONDS)
    if (tries > MAX_WRONG_TRIES) {
      await redis.del(key)
      throw wrongCode()
    }

    const stored = JSON.parse(raw) as StoredCode
    const given = hashCode(code, `${purpose}:${challenge}`)
    if (!isSame(given, Buffer.from(stored.hash, "base64"))) throw wrongCode()
    if ((await redis.del(key)) !== 1) throw wrongCode()

    const data = stored.sealed
      ? JSON.parse(decrypt(Buffer.from(stored.sealed, "base64"), key))
      : undefined
    return { email: stored.email, data: data as Data }
  })
}
