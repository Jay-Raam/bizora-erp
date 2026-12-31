import { useQuery } from "@tanstack/react-query"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ChatFileDocument, StartChatFileDocument } from "@/graphql/generated/graphql"
import { ApiError, callApi } from "@/lib/api"
import { openFile, sealFile } from "@/shared/chat/crypto"
import {
  CHAT_FILES,
  chatFileType,
  LARGEST_CHAT_FILE,
  safeChatName,
  SEAL_BYTES,
  type ChatFileType,
  type SentFile,
} from "@/shared/chat/files"
import type { Place } from "./chat-device"
import { makePhoto } from "./pictures"

/** Files are encrypted before they leave this device, and opened after they came back. */

async function askRelay(address: string, ticket: string, body?: Uint8Array<ArrayBuffer>) {
  const reply = await fetch(address, {
    method: body ? "PUT" : "GET",
    headers: { authorization: ticket },
    body,
  }).catch(() => null)
  if (reply?.ok) return reply
  throw new ApiError(
    body
      ? "The file could not be sent. Check your internet connection and try again."
      : "The file could not be fetched. Check your internet connection and try again.",
    "OFFLINE"
  )
}

async function upload(
  at: Place,
  chatId: string,
  content: Blob,
  about: Pick<SentFile, "name" | "type" | "photo" | "seconds">
): Promise<SentFile> {
  const bytes = content.size
  const { startChatFile } = await callApi(StartChatFileDocument, {
    at,
    chatId,
    bytes: bytes + SEAL_BYTES,
  })
  const { id, address, ticket } = startChatFile
  const { key, sealed } = await sealFile(id, await content.arrayBuffer())
  await askRelay(address, ticket, sealed)
  return { id, key, bytes, ...about }
}

/** Why this file cannot be sent, or nothing. A photo is made smaller first, so its size is fine. */
export function whyNot(file: File, asPhoto: boolean): string | null {
  const type = chatFileType(file.name)
  if (asPhoto && !file.type.startsWith("image/")) return `${file.name} is not a photo.`
  if (!asPhoto && (!type || type === "webm" || type === "m4a"))
    return `${file.name} cannot be sent. PDF, pictures, Word, Excel, PowerPoint, CSV, text and ZIP can.`
  if (!asPhoto && file.size > LARGEST_CHAT_FILE)
    return `${file.name} is too large. A file can have 10 MB at most.`
  if (file.size === 0) return `${file.name} is empty.`
  return null
}

export async function sendPhoto(at: Place, chatId: string, file: File) {
  const { photo, width, height, thumb } = await makePhoto(file)
  return upload(at, chatId, photo, {
    name: safeChatName(file.name, "jpg"),
    type: "jpg",
    photo: { width, height, thumb },
  })
}

export function sendFile(at: Place, chatId: string, file: File) {
  const type = chatFileType(file.name)!
  return upload(at, chatId, file, { name: safeChatName(file.name, type), type })
}

export const sendVoice = (
  at: Place,
  chatId: string,
  { sound, type, seconds }: Recording
) => upload(at, chatId, sound, { name: safeChatName("Voice note", type), type, seconds })

export type Recording = { sound: Blob; type: ChatFileType; seconds: number }

async function fetchFile(at: Place, file: SentFile): Promise<Blob> {
  const { chatFile } = await callApi(ChatFileDocument, { at, id: file.id })
  const reply = await askRelay(chatFile.address, chatFile.ticket)
  const sealed = new Uint8Array(await reply.arrayBuffer())
  try {
    const content = await openFile(file.id, file.key, sealed)
    // The type comes from our own list, never from the person who sent it.
    return new Blob([content], { type: CHAT_FILES[file.type] })
  } catch {
    throw new ApiError("The file was damaged on the way.", "INVALID")
  }
}

/** The opened file, once somebody wants it. */
export function useChatFile(file: SentFile, enabled: boolean) {
  const { at } = useWorkspace().settings
  return useQuery({
    queryKey: ["chat file on this device", file.id],
    queryFn: () => fetchFile(at, file),
    enabled,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  })
}

export function saveOnDevice(content: Blob, file: SentFile) {
  const address = URL.createObjectURL(content)
  const link = document.createElement("a")
  link.href = address
  link.download = safeChatName(file.name, file.type)
  link.click()
  // The browser needs the address a moment longer.
  setTimeout(() => URL.revokeObjectURL(address), 10_000)
}
