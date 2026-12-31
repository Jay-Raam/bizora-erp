import type { Opened } from "./chat-device"

/** What to show in place of a text that is not there. */
export function describeOpened(opened: Opened | undefined): string {
  if (!opened) return "…"
  if (opened.state === "open") return opened.content.text
  if (opened.state === "deleted") return "This message was deleted"
  if (opened.state === "closed") return "Sent before your chat PIN was made"
  return "This message could not be opened"
}
