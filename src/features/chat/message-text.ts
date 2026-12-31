import type { Message, Opened } from "./chat-device"

/** What to show in place of a text that is not there. */
export function describeOpened(opened: Opened | undefined): string {
  if (!opened) return "…"
  if (opened.state === "open") return opened.content.text
  if (opened.state === "deleted") return "This message was deleted"
  if (opened.state === "closed") return "Sent before your chat PIN was made"
  return "This message could not be opened"
}

/** What happened to a group, as a sentence. */
export function describeNote(
  { note, senderId }: Message,
  nameOf: (id: string) => string
): string {
  if (!note) return ""
  const [who, whom] = [nameOf(senderId), note.person ? nameOf(note.person) : ""]
  switch (note.kind) {
    case "created":
      return `${who} made the group "${note.name}"`
    case "renamed":
      return `${who} renamed the group to "${note.name}"`
    case "added":
      return `${who} added ${whom}`
    case "removed":
      return `${who} took ${whom} out of the group`
    case "left":
      return `${who} left the group`
    case "madeAdmin":
      return `${who} made ${whom} an admin`
    case "noAdmin":
      return `${whom} is no admin any more`
    default:
      return "The group was changed"
  }
}
