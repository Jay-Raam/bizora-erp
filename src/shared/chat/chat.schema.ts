import { z } from "zod"

export const LONGEST_MESSAGE = 4000
/** Somebody whose chat asked for news this recently is online. */
export const ONLINE_SECONDS = 45

/** "12345678", "11111111", "87654321" and the like are the first ones anybody tries. */
function isEasy(pin: string) {
  const steps = [...pin].slice(1).map((sign, index) => {
    return sign.charCodeAt(0) - pin.charCodeAt(index)
  })
  return steps.every((step) => step === steps[0]) || /^(.{1,4})\1+$/.test(pin)
}

export const chatPinSchema = z
  .string()
  .min(8, "Use at least 8 digits or letters.")
  .max(64, "Use 64 at most.")
  .refine((pin) => !isEasy(pin), "That is too easy to guess. Choose another one.")

const base64 = (smallest: number, largest: number) =>
  z
    .string()
    .min(smallest)
    .max(largest)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/)

/** A point on the curve P-256 is always 65 bytes. */
const publicKey = base64(88, 88)

export const lockedKeysSchema = z.object({
  salt: base64(24, 24),
  proof: base64(44, 44),
  backup: base64(100, 2000),
})
export const chatKeysSchema = lockedKeysSchema.extend({
  exchangeKey: publicKey,
  signingKey: publicKey,
})
export const adminKeySchema = chatKeysSchema.omit({ signingKey: true, proof: true })

const sealedKey = base64(200, 400)
export const newChatKeySchema = z.object({
  version: z.int().min(1).max(100_000),
  copies: z
    .array(z.object({ keysId: z.uuid(), sealed: sealedKey }))
    .min(1)
    .max(500),
  adminKeyId: z.uuid(),
  adminSealed: sealedKey,
})

export const newMessageSchema = z.object({
  clientId: z.uuid(),
  version: z.int().min(1),
  // A long message in Tamil takes three bytes for each letter, and a third more as text.
  sealed: base64(100, 40_000),
})
export type NewMessage = z.infer<typeof newMessageSchema>
export type NewChatKey = z.infer<typeof newChatKeySchema>
export type ChatKeysValues = z.infer<typeof chatKeysSchema>
export type LockedKeysValues = z.infer<typeof lockedKeysSchema>
export type AdminKeyValues = z.infer<typeof adminKeySchema>

export const openingReasonSchema = z
  .string()
  .trim()
  .min(10, "Say why, in at least 10 letters.")
  .max(500, "Use 500 letters at most.")

/** What is inside an encrypted message. Checked after opening, because another device wrote it. */
export const messageContentSchema = z.object({
  text: z.string().min(1).max(LONGEST_MESSAGE),
  replyTo: z
    .object({ author: z.string().max(200), text: z.string().max(200) })
    .optional(),
})
export type MessageContent = z.infer<typeof messageContentSchema>
