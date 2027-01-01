import type { MessageContent } from "@/shared/chat/chat.schema"
import { formatMoment } from "@/shared/moments"
import { DOCUMENT_KINDS } from "@/shared/trade/document-kinds"
import type { Message, Opened } from "./chat-device"

/** What to show in place of a text that is not there. */
export function describeOpened(opened: Opened | undefined): string {
  if (!opened) return "…"
  if (opened.state === "open") return describeContent(opened.content)
  if (opened.state === "deleted") return "This message was deleted"
  if (opened.state === "closed") return "Sent before you chatted on this device"
  return "This message could not be opened"
}

function describeCall({ video, seconds, room }: NonNullable<MessageContent["call"]>) {
  if (room) return video ? "Started a video call" : "Started a call"
  const kind = video ? "video call" : "voice call"
  if (seconds === null) return `Missed ${kind}`
  const minutes = Math.floor(seconds / 60)
  return `${video ? "Video call" : "Voice call"}, ${minutes}:${String(seconds % 60).padStart(2, "0")}`
}

/** A message in one line: its text, or what it carries. */
export function describeContent({ text, file, record, call }: MessageContent): string {
  if (call) return describeCall(call)
  if (record && !text) return `${DOCUMENT_KINDS[record.kind].label} ${record.number}`
  if (!file) return text
  if (file.seconds !== undefined) return "Voice note"
  const name = file.photo ? "Photo" : file.name
  return text ? `${name}: ${text}` : name
}

const whenOf = (at: string | null) =>
  at ? formatMoment(new Date(at).toISOString()) : "another time"

/** What happened to a group or a meeting, as a sentence. */
export function describeNote(
  { note, senderId }: Message,
  nameOf: (id: string) => string,
  what: "group" | "meeting" = "group"
): string {
  if (!note) return ""
  const [who, whom] = [nameOf(senderId), note.person ? nameOf(note.person) : ""]
  switch (note.kind) {
    case "created":
      return `${who} made the group "${note.name}"`
    case "opened":
      return `"${note.name}" was opened`
    case "renamed":
      return `${who} renamed the ${what} to "${note.name}"`
    case "added":
      return `${who} added ${whom}`
    case "removed":
      return `${who} took ${whom} out of the ${what}`
    case "left":
      return `${who} left the ${what}`
    case "madeAdmin":
      return `${who} made ${whom} an admin`
    case "noAdmin":
      return `${whom} is no admin any more`
    case "planned":
      return `${who} planned "${note.name}" for ${whenOf(note.at)}`
    case "moved":
      return `${who} moved the meeting to ${whenOf(note.at)}`
    case "cancelled":
      return `${who} cancelled the meeting`
    case "joined":
      return `${who} came in with the link`
    default:
      return `The ${what} was changed`
  }
}
