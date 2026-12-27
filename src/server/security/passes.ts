import "server-only"
import { AppError } from "../errors"
import { randomToken, sha256 } from "./crypto"
import { requireRedis } from "./redis"

const PASS_LASTS_SECONDS = 10 * 60

/** The step a person may do next, after getting the step before it right. */
export type PassPurpose = "second-step" | "new-password"

const passKey = (purpose: PassPurpose, pass: string) =>
  `pass:${purpose}:${sha256(pass).toString("base64url")}`

const expired = () => new AppError("INVALID", "This took too long. Please start again.")

export async function givePass(purpose: PassPurpose, userId: string): Promise<string> {
  const pass = randomToken()
  await requireRedis((redis) =>
    redis.set(passKey(purpose, pass), userId, "EX", PASS_LASTS_SECONDS)
  )
  return pass
}

/** Reads who the pass is for and leaves it valid, for steps that can be retried. */
export async function readPass(
  purpose: PassPurpose,
  pass: string | undefined
): Promise<string> {
  if (!pass) throw expired()
  const userId = await requireRedis((redis) => redis.get(passKey(purpose, pass)))
  if (!userId) throw expired()
  return userId
}

/** Uses the pass up. Only one request can succeed. */
export async function spendPass(purpose: PassPurpose, pass: string): Promise<void> {
  const removed = await requireRedis((redis) => redis.del(passKey(purpose, pass)))
  if (removed !== 1) throw expired()
}
