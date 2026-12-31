import { z } from "zod"

/** What can be sent, by its ending. Nothing that a computer would run or open as a web page. */
export const CHAT_FILES = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  doc: "application/msword",
  xls: "application/vnd.ms-excel",
  csv: "text/csv",
  txt: "text/plain",
  zip: "application/zip",
  m4a: "audio/mp4",
  webm: "audio/webm",
} as const
export type ChatFileType = keyof typeof CHAT_FILES
const TYPES = Object.keys(CHAT_FILES) as ChatFileType[]

export const LARGEST_CHAT_FILE = 10 * 1024 * 1024
/** Encrypting adds a random start and a seal. */
export const SEAL_BYTES = 28
/** For each organisation. Cloudflare gives 5 GB for nothing. */
export const CHAT_SPACE = 1024 * 1024 * 1024
export const LONGEST_VOICE_SECONDS = 5 * 60
export const LARGEST_THUMB = 16_000

/** The type of a file, or nothing when it cannot be sent. */
export function chatFileType(name: string): ChatFileType | null {
  const ending = name.toLowerCase().split(".").pop() ?? ""
  const known = ending === "jpeg" ? "jpg" : ending
  return TYPES.find((type) => type === known) ?? null
}

/** Without signs that mean something to a computer, and always with the right ending. */
export function safeChatName(name: string, type: ChatFileType): string {
  const base = name
    .replace(/\.[^.]*$/, "")
    .replace(/[\p{C}<>:"/\\|?*]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
  return `${base || "File"}.${type}`
}

/** The part of a message about its file. The key is in here, so only readers of the message have it. */
export const sentFileSchema = z.object({
  id: z.uuid(),
  key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  name: z.string().min(1).max(200),
  type: z.enum(TYPES),
  bytes: z.int().min(1).max(LARGEST_CHAT_FILE),
  photo: z
    .object({
      width: z.int().min(1).max(10_000),
      height: z.int().min(1).max(10_000),
      /** A small JPEG, so that a chat with many photos opens at once. */
      thumb: z
        .string()
        .max(LARGEST_THUMB)
        .regex(/^[A-Za-z0-9+/]+={0,2}$/),
    })
    .optional(),
  /** Only of a voice note. */
  seconds: z
    .number()
    .min(0)
    .max(LONGEST_VOICE_SECONDS + 5)
    .optional(),
})
export type SentFile = z.infer<typeof sentFileSchema>

/** "340 KB", "2.4 MB", "1 GB" */
export function formatBytes(bytes: number): string {
  const kilo = bytes / 1024
  if (kilo < 1024) return `${Math.max(1, Math.round(kilo))} KB`
  const [size, unit] =
    kilo < 1024 * 1024 ? [kilo / 1024, "MB"] : [kilo / 1024 / 1024, "GB"]
  return `${Number(size.toFixed(1))} ${unit}`
}
