import "server-only"
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto"
import { getConfig } from "../config"

const IV_BYTES = 12
const TAG_BYTES = 16

/** One master key, split so that a key is never used for two jobs. */
function keyFor(purpose: "encrypt" | "code"): Buffer {
  return Buffer.from(
    hkdfSync("sha256", getConfig().ENCRYPTION_KEY, "", `keel:${purpose}`, 32)
  )
}

/** 256 random bits: far too many to guess. */
export const randomToken = () => randomBytes(32).toString("base64url")

export const randomSixDigits = () => String(randomInt(1_000_000)).padStart(6, "0")

/** For long random tokens. Short codes need `hashCode`, because all of them can be tried. */
export const sha256 = (value: string) => createHash("sha256").update(value).digest()

/** A keyed hash, so a leaked store of codes cannot be reversed without the key. */
export function hashCode(code: string, boundTo: string): Buffer {
  return createHmac("sha256", keyFor("code")).update(`${boundTo}:${code}`).digest()
}

export function isSame(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b)
}

/** `context` ties the secret to its place, so it cannot be copied to another record and read there. */
export function encrypt(plain: string | Uint8Array, context: string): Buffer {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv("aes-256-gcm", keyFor("encrypt"), iv).setAAD(
    Buffer.from(context)
  )
  const body = Buffer.concat([
    cipher.update(typeof plain === "string" ? Buffer.from(plain) : plain),
    cipher.final(),
  ])
  return Buffer.concat([iv, cipher.getAuthTag(), body])
}

export const decrypt = (sealed: Buffer, context: string): string =>
  decryptBytes(sealed, context).toString("utf8")

export function decryptBytes(sealed: Buffer, context: string): Buffer {
  const iv = sealed.subarray(0, IV_BYTES)
  const tag = sealed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES)
  const decipher = createDecipheriv("aes-256-gcm", keyFor("encrypt"), iv, {
    authTagLength: TAG_BYTES,
  })
    .setAAD(Buffer.from(context))
    .setAuthTag(tag)
  const body = sealed.subarray(IV_BYTES + TAG_BYTES)
  return Buffer.concat([decipher.update(body), decipher.final()])
}
