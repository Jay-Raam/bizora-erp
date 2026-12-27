import "server-only"
import { randomBytes } from "node:crypto"
import { authDatabase } from "../../db/client"
import { AppError } from "../../errors"
import { decrypt, encrypt, hashCode } from "../../security/crypto"
import { limitRate } from "../../security/rate-limit"
import type { Client } from "../../security/sessions"
import { findTotpStep } from "../../security/totp"
import {
  addSecurityEvent,
  claimRecoveryCode,
  claimTotpStep,
  updateUser,
  type User,
} from "./auth.repository"

const RECOVERY_CODES = 10
/** No 0, O, 1, I or L, which are easy to mix up on paper. */
const RECOVERY_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

const mfaContext = (userId: string) => `mfa:${userId}`

const wrong = () =>
  new AppError("INVALID", "That code is wrong or was already used.", "code")

/** Checks an authenticator code or a recovery code. Each works once. */
export async function checkSecondStep(
  user: User,
  code: string,
  client: Client
): Promise<void> {
  await limitRate("secondStepUser", user.id)
  if (!user.mfaEnabledAt || !user.mfaSecret) throw wrong()

  if (/^\d{6}$/.test(code)) {
    const step = findTotpStep(decrypt(user.mfaSecret, mfaContext(user.id)), code)
    if (step === null || !(await claimTotpStep(user.id, step))) throw wrong()
    return
  }
  if (!(await claimRecoveryCode(user.id, hashRecoveryCode(user.id, code)))) throw wrong()
  await addSecurityEvent(authDatabase(), user.id, "recovery-code-used", client)
}

export async function saveMfaSecret(userId: string, secret: string) {
  await updateUser(authDatabase(), userId, {
    mfaSecret: encrypt(secret, mfaContext(userId)),
  })
}

/** For the first code from a newly added app, before the second step is turned on. */
export async function checkNewAuthenticator(user: User, code: string): Promise<void> {
  await limitRate("secondStepUser", user.id)
  if (!user.mfaSecret) throw new AppError("INVALID", "Start the setup again.")
  const step = findTotpStep(decrypt(user.mfaSecret, mfaContext(user.id)), code)
  if (step === null || !(await claimTotpStep(user.id, step))) throw wrong()
}

export function createRecoveryCodes(userId: string): {
  codes: string[]
  hashes: Buffer[]
} {
  const codes = Array.from({ length: RECOVERY_CODES }, createRecoveryCode)
  return { codes, hashes: codes.map((code) => hashRecoveryCode(userId, code)) }
}

function createRecoveryCode(): string {
  let letters = ""
  while (letters.length < 10) {
    const [byte] = randomBytes(1)
    // Values past the last full round are skipped, so every letter is equally likely.
    if (byte < 256 - (256 % RECOVERY_LETTERS.length)) {
      letters += RECOVERY_LETTERS[byte % RECOVERY_LETTERS.length]
    }
  }
  return `${letters.slice(0, 5)}-${letters.slice(5)}`
}

function hashRecoveryCode(userId: string, code: string): Buffer {
  return hashCode(code.toUpperCase().replace(/[^A-Z0-9]/g, ""), `recovery:${userId}`)
}
