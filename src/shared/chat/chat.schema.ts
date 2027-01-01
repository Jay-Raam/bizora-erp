import { z } from "zod"
import { ALL_DOCUMENT_KINDS } from "../trade/document-kinds"
import { sentFileSchema } from "./files"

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

/** The ones used longest ago are forgotten when there are more. */
export const MOST_DEVICES = 8

/** A point on the curve P-256 is always 65 bytes. */
const publicKey = base64(88, 88)

/** Private keys, sealed for a device or for the keys of the owner. */
const sealedSecret = base64(400, 2000)
const copiesOfKeys = z
  .array(z.object({ keysId: z.uuid(), sealed: sealedSecret }))
  .min(1)
  .max(500)

/** A device that chats the first time. It makes new keys, and seals them for all devices. */
export const newDeviceSchema = z.object({
  deviceId: z.uuid(),
  deviceKey: publicKey,
  exchangeKey: publicKey,
  signingKey: publicKey,
  copies: z
    .array(z.object({ deviceId: z.uuid(), sealed: sealedSecret }))
    .min(1)
    // With the PIN, and with itself.
    .max(MOST_DEVICES + 2),
})
export const sharedKeysSchema = z.object({ deviceId: z.uuid(), copies: copiesOfKeys })
export const pinProofSchema = base64(44, 44)
export const newPinSchema = z.object({
  deviceId: z.uuid(),
  deviceKey: publicKey,
  salt: base64(24, 24),
  proof: pinProofSchema,
  backup: base64(100, 2000),
  copies: copiesOfKeys,
})
export const adminKeySchema = z.object({
  exchangeKey: publicKey,
  ownerKeysId: z.uuid(),
  sealed: sealedSecret,
})

const sealedKey = base64(200, 400)
export const newChatKeySchema = z.object({
  /** With which keys of their own the person signed it. Old ones are refused. */
  keysId: z.uuid(),
  version: z.int().min(1).max(100_000),
  copies: z
    .array(z.object({ keysId: z.uuid(), sealed: sealedKey }))
    .min(1)
    .max(500),
  adminKeyId: z.uuid(),
  adminSealed: sealedKey,
})

export const newMessageSchema = z.object({
  keysId: z.uuid(),
  clientId: z.uuid(),
  version: z.int().min(1),
  // A long message in Tamil takes three bytes for each letter, and a third more as text.
  sealed: base64(100, 40_000),
  /** Of the file that is in the message, so that it goes when the message is deleted. */
  fileId: z.uuid().nullish(),
  /** Of the call that the message invites to, so that phones say so. */
  roomId: z.uuid().nullish(),
})
export type NewMessage = z.infer<typeof newMessageSchema>
export type NewChatKey = z.infer<typeof newChatKeySchema>
export type NewDevice = z.infer<typeof newDeviceSchema>
export type SharedKeys = z.infer<typeof sharedKeysSchema>
export type NewPin = z.infer<typeof newPinSchema>
export type AdminKeyValues = z.infer<typeof adminKeySchema>

export const openingReasonSchema = z
  .string()
  .trim()
  .min(10, "Say why, in at least 10 letters.")
  .max(500, "Use 500 letters at most.")

/** 32 random bytes. LiveKit passes the call on and never gets it. */
const roomKey = z.string().regex(/^[A-Za-z0-9+/]{43}=$/)

/** What is inside an encrypted message. Checked after opening, because another device wrote it. */
export const messageContentSchema = z
  .object({
    text: z.string().max(LONGEST_MESSAGE),
    replyTo: z
      .object({ author: z.string().max(200), text: z.string().max(200) })
      .optional(),
    file: sentFileSchema.optional(),
    /** Written by the device that called, when the call is over. */
    call: z
      .object({
        video: z.boolean(),
        /** Empty when nobody answered. */
        seconds: z.int().min(0).max(86_400).nullable(),
        /** A call that others can join. Its key is here, so only this chat can take part. */
        room: z.object({ id: z.uuid(), key: roomKey }).optional(),
      })
      .optional(),
    /** A record of Bizora. Each reader sees of it what their own role allows. */
    record: z
      .object({
        kind: z.enum(ALL_DOCUMENT_KINDS),
        id: z.uuid(),
        number: z.string().max(60),
      })
      .optional(),
  })
  .refine(({ text, file, record, call }) => text !== "" || file || record || call)
export type MessageContent = z.infer<typeof messageContentSchema>

// ---------- Groups ----------

export const MOST_IN_GROUP = 200
export const groupNameSchema = z
  .string()
  .trim()
  .min(2, "Give the group a name.")
  .max(60, "Use 60 letters at most.")
export const groupPeopleSchema = z
  .array(z.uuid())
  .min(1, "Choose at least one person.")
  .max(MOST_IN_GROUP - 1, `A group can have ${MOST_IN_GROUP} people at most.`)

export const NOTE_KINDS = [
  "created",
  "opened",
  "planned",
  "moved",
  "cancelled",
  "joined",
  "renamed",
  "added",
  "removed",
  "left",
  "madeAdmin",
  "noAdmin",
] as const
/** What happened to a group. `person` is who it happened to. */
export type ChatNote = {
  kind: (typeof NOTE_KINDS)[number]
  person?: string
  name?: string
  /** When a meeting takes place now. */
  at?: string
}

// ---------- Profile, reactions and changes ----------

export const aboutSchema = z.string().trim().max(140, "Use 140 letters at most.")
/** The photo is cut to a square of this size. */
export const PHOTO_SIZE = 256
/** A message can be changed this long after it was sent. */
export const EDIT_MINUTES = 15

export const REACTIONS = ["👍", "❤️", "😂", "😮", "🙏", "✅"] as const
export type Reaction = (typeof REACTIONS)[number]
/** Checked after opening. Only these pass, so a reaction can never be a text. */
export const reactionSchema = z.object({ emoji: z.enum(REACTIONS) })

export const sealedAgainSchema = z.object({
  keysId: z.uuid(),
  version: z.int().min(1),
  sealed: newMessageSchema.shape.sealed,
})
export type SealedAgain = z.infer<typeof sealedAgainSchema>

// ---------- Status ----------

export const AVAILABILITIES = ["", "available", "busy", "meeting", "away"] as const
export type Availability = (typeof AVAILABILITIES)[number]
export const availabilitySchema = z.object({
  availability: z.enum(AVAILABILITIES),
  /** For so many minutes. Empty until it is changed. */
  minutes: z
    .int()
    .min(5)
    .max(24 * 60)
    .nullable(),
})
/** What somebody shows to everybody is erased after this. */
export const STATUS_HOURS = 24
export const LONGEST_STATUS = 500

// ---------- Calls ----------

const device = { by: z.uuid() }
/**
 * What two devices say to each other to set up a call. Each comes signed by the person, so nobody in
 * between can put themselves into the call. `by` is the window that speaks: one person may have the
 * app open twice.
 */
export const callSignalSchema = z.discriminatedUnion("type", [
  z.object({ ...device, type: z.literal("ring"), video: z.boolean(), at: z.number() }),
  z.object({ ...device, type: z.literal("accept") }),
  z.object({ ...device, type: z.literal("decline"), busy: z.boolean() }),
  z.object({ ...device, type: z.literal("offer"), sdp: z.string().max(14_000) }),
  z.object({ ...device, type: z.literal("answer"), sdp: z.string().max(14_000) }),
  z.object({
    ...device,
    type: z.literal("ways"),
    /** Addresses at which this device may be reached. */
    candidates: z
      .array(
        z.object({
          candidate: z.string().max(500),
          sdpMid: z.string().max(20).nullable(),
          sdpMLineIndex: z.int().min(0).max(20).nullable(),
        })
      )
      .max(30),
  }),
  z.object({
    ...device,
    type: z.literal("state"),
    muted: z.boolean(),
    shows: z.enum(["nothing", "camera", "screen"]),
  }),
  /** The networks block a direct call, so it goes on in a room of LiveKit. */
  z.object({ ...device, type: z.literal("room"), id: z.uuid(), key: roomKey }),
  z.object({ ...device, type: z.literal("end") }),
])
export type CallSignal = z.infer<typeof callSignalSchema>
type Unsigned<Signal> = Signal extends unknown ? Omit<Signal, "by"> : never
export type NewCallSignal = Unsigned<CallSignal>
/** After this nobody rings any more. */
export const RING_SECONDS = 45

// ---------- Meetings ----------

export const MEETING_MINUTES = [15, 30, 45, 60, 90, 120] as const
/** People hear of it this long before. */
export const REMIND_MINUTES = 10
export const meetingSchema = z.object({
  title: z
    .string()
    .trim()
    .min(2, "Say what the meeting is about.")
    .max(60, "Use 60 letters at most."),
  startsAt: z
    .date()
    .refine(
      (at) => at.getTime() > Date.now() - 5 * 60_000,
      "Choose a time that is still to come."
    )
    .refine(
      (at) => at.getTime() < Date.now() + 366 * 86_400_000,
      "Choose a day within a year."
    ),
  minutes: z.union(MEETING_MINUTES.map((minutes) => z.literal(minutes))),
  isOpen: z.boolean(),
})
/** Nobody has to be chosen for a meeting that people join with its link. */
export const meetingPeople = (isOpen: boolean) =>
  isOpen ? groupPeopleSchema.or(z.tuple([])) : groupPeopleSchema
export type MeetingValues = z.infer<typeof meetingSchema>
