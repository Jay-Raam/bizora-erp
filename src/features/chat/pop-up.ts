import type { QueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { ChatHomeDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { openAll, type Place } from "./chat-device"
import { describeOpened } from "./message-text"
import { fetchMyKeys } from "./my-keys"
import { filterOf, hideIn } from "./word-filter"

/** The chat that is open on the screen, if one is. */
function isOpenNow(chatId: string, personId: string | null) {
  const asked = new URLSearchParams(location.search)
  return (
    location.pathname.endsWith("/chat") &&
    (asked.get("group") === chatId ||
      asked.get("meeting") === chatId ||
      (personId !== null && asked.get("with") === personId))
  )
}

/**
 * Says inside the app that somebody wrote. The text is opened here, on the device, so this one may
 * show it, unlike a notification of the phone.
 */
export async function popUp(
  at: Place,
  chatId: string,
  queries: QueryClient,
  open: (address: string) => void
) {
  if (document.visibilityState !== "visible") return
  const { chatHome } = await queries.fetchQuery({
    queryKey: ["ChatHome", { at }],
    queryFn: () => callApi(ChatHomeDocument, { at }),
    staleTime: 1_000,
  })
  const entry = chatHome.chats.find((chat) => chat.id === chatId)
  const { mine, me, people, pin } = chatHome
  if (!entry || !mine || entry.muted || entry.unread === 0) return
  const { last, personId } = entry
  if (last.note || last.senderId === me?.id || isOpenNow(chatId, personId)) return

  let text = "New message"
  const keys = await fetchMyKeys(queries, at, mine.id).catch(() => null)
  // Of a locked chat only the name is shown.
  if (keys && entry.key && !entry.locked && !pin?.locksAll) {
    const opened = await openAll(chatId, [last], [entry.key], keys)
    text = describeOpened(hideIn(opened[last.id], filterOf(chatHome.wordRules)))
  }
  const writer = people.find((person) => person.id === last.senderId)?.name
  toast(entry.name, {
    // A newer one of the same chat takes its place.
    id: `chat ${chatId}`,
    description:
      (entry.kind === "group" || entry.kind === "meeting") && writer
        ? `${writer}: ${text}`
        : text.slice(0, 140),
    action: {
      label: "Open",
      onClick: () => open(personId ? `with=${personId}` : `group=${chatId}`),
    },
  })
}
