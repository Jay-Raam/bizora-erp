import type { QueryClient } from "@tanstack/react-query"
import { ChatHomeDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import type { Me, Place } from "../chat-device"
import { readDeviceKeys } from "../device-store"
import { hearSignal } from "./engine"
import { joinRoom } from "./rooms"
import { openSignal } from "./signals"

/** Gets who is calling, on any page of the app, and hands the signal on once it is opened. */
export async function hearCall(
  at: Place,
  note: { chat: string; from: string; sealed: string },
  queries: QueryClient,
  onLogged: (chatId: string, personId: string) => void
) {
  const { chatHome } = await queries.fetchQuery({
    queryKey: ["ChatHome", { at }],
    queryFn: () => callApi(ChatHomeDocument, { at }),
    staleTime: 60_000,
  })
  const { mine, me: myself, adminKey, people } = chatHome
  if (!mine || !myself || !adminKey) return
  const keys = await readDeviceKeys(mine.id)
  // The chat PIN was not entered on this device, so it cannot take part.
  if (!keys) return
  const me: Me = { keysId: mine.id, exchangeKey: mine.exchangeKey, keys }
  const heard = await openSignal(at, me, note)
  if (!heard) return
  const personId = note.from
  const name = people.find((person) => person.id === personId)?.name ?? "Someone"
  hearSignal(
    heard,
    myself.id,
    (video) => ({
      call: { chatId: note.chat, personId, name, video },
      inChat: { at, chatId: note.chat, adminKey, me },
    }),
    () => onLogged(note.chat, personId),
    (room, key, video) => void joinRoom(at, room, key, video)
  )
}
