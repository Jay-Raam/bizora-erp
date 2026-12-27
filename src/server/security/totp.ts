import "server-only"
import { createHmac, randomBytes } from "node:crypto"

const STEP_SECONDS = 30
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

/** 160 random bits, written in the base32 form that authenticator apps expect. */
export function createTotpSecret(): string {
  let bits = ""
  for (const byte of randomBytes(20)) bits += byte.toString(2).padStart(8, "0")
  return (bits.match(/.{5}/g) ?? []).map((group) => BASE32[parseInt(group, 2)]).join("")
}

function decodeBase32(secret: string): Buffer {
  let bits = ""
  for (const letter of secret) bits += BASE32.indexOf(letter).toString(2).padStart(5, "0")
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((group) => parseInt(group, 2)))
}

/** The 6-digit code for one 30-second step (RFC 6238). */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const digest = createHmac("sha1", decodeBase32(secret)).update(counter).digest()
  const offset = digest[19] & 0xf
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0")
}

export const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP_SECONDS)

/** Returns the step a code belongs to, allowing for a phone clock that is up to 30 seconds off. */
export function findTotpStep(
  secret: string,
  code: string,
  now = Date.now()
): number | null {
  const step = currentStep(now)
  return (
    [step, step - 1, step + 1].find(
      (candidate) => totpCode(secret, candidate) === code
    ) ?? null
  )
}

export function totpUri(secret: string, email: string, issuer: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(email)}`
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`
}
