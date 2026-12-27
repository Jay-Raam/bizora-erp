import "server-only"
import { hash, verify } from "@node-rs/argon2"

/** Argon2id with OWASP's 19 MiB setting. */
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 }

export const hashPassword = (password: string) => hash(password, OPTIONS)

let decoy: Promise<string> | undefined

/**
 * Without a hash it still does the same work, so the reply takes as long
 * for an unknown email as for a wrong password.
 */
export async function verifyPassword(password: string, storedHash: string | undefined) {
  decoy ??= hashPassword("no account has this password")
  const matches = await verify(storedHash ?? (await decoy), password)
  return matches && storedHash !== undefined
}
