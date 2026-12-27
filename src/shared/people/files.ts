/** Papers of an employee. No scripts, no Office files: those can carry programs. */

export const FILE_KINDS = [
  "identity",
  "address",
  "education",
  "contract",
  "tax",
  "other",
] as const
export type FileKind = (typeof FILE_KINDS)[number]
export const FILE_KIND_LABELS: Record<FileKind, string> = {
  identity: "Proof of identity",
  address: "Proof of address",
  education: "Certificate",
  contract: "Letter or contract",
  tax: "Tax proof",
  other: "Other",
}

export const FILE_TYPES = ["application/pdf", "image/jpeg", "image/png"] as const
export type FileType = (typeof FILE_TYPES)[number]

/** Vercel takes 4.5 MB at most, with the rest of the form. */
export const LARGEST_FILE = 4_000_000
export const MOST_FILES = 50

const STARTS: [FileType, number[]][] = [
  ["application/pdf", [0x25, 0x50, 0x44, 0x46, 0x2d]],
  ["image/jpeg", [0xff, 0xd8, 0xff]],
  ["image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]],
]

/** Looks at the first bytes, because a name or a stated type can say anything. */
export function findFileType(content: Uint8Array): FileType | null {
  const found = STARTS.find(([, start]) =>
    start.every((byte, index) => content[index] === byte)
  )
  return found ? found[0] : null
}

const ENDINGS: Record<FileType, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
}

/** Keeps the words of a name, and always gives it the ending of what is really inside. */
export function safeFileName(name: string, type: FileType): string {
  const words = name
    .replace(/\.[^.]{1,8}$/, "")
    .replace(/[\p{Cc}\p{Cf}"\\/:*?<>|;%]+/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s.]+|[\s.]+$/g, "")
    .slice(0, 100)
  return `${words || "File"}.${ENDINGS[type]}`
}

export const formatBytes = (bytes: number) =>
  bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1000))} KB`
    : `${(bytes / 1_000_000).toFixed(1)} MB`
