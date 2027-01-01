import { useQueryClient } from "@tanstack/react-query"
import { PhoneIcon, VideoIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { ChatRoomDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useCall } from "@/stores/call"
import { useChatLine } from "@/stores/chat-line"
import { useRoom } from "@/stores/room"
import type { InChat } from "../chat-device"
import { joinRoom, startRoom } from "./rooms"

const useIsBusy = () => {
  const inCall = useCall((state) => state.phase !== "none")
  const inRoom = useRoom((state) => state.phase !== "none")
  return inCall || inRoom
}
const say = async (work: Promise<string | null>) => {
  const problem = await work
  if (problem) toast.error(problem)
}

/** The call that goes on in this chat, if one does. */
const useRoomOf = (inChat: InChat) =>
  useApi(
    ChatRoomDocument,
    { at: inChat.at, chatId: inChat.chatId },
    { refetchInterval: 15_000 }
  ).data?.chatRoom ?? null

/** Starting a call in this chat. One at a time: the bar invites to the one that goes on. */
export function useStartRoom(inChat: InChat, name: string, to: string[]) {
  const queries = useQueryClient()
  const isBusy = useIsBusy()
  const room = useRoomOf(inChat)
  const start = (video: boolean) =>
    say(
      startRoom(inChat, name, video, () => {
        useChatLine.getState().tell({ type: "news", chat: inChat.chatId, to })
        void queries.invalidateQueries({ queryKey: ["Chat"] })
        void queries.invalidateQueries({ queryKey: ["ChatHome"] })
      })
    )
  return { room, isBusy, start }
}

export function RoomButtons({
  inChat,
  name,
  to,
}: {
  inChat: InChat
  name: string
  to: string[]
}) {
  const { room, isBusy, start } = useStartRoom(inChat, name, to)
  if (room) return null
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Start a voice call in ${name}`}
        disabled={isBusy}
        onClick={() => start(false)}
      >
        <PhoneIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Start a video call in ${name}`}
        disabled={isBusy}
        onClick={() => start(true)}
      >
        <VideoIcon />
      </Button>
    </>
  )
}

/** Otherwise a visitor of the demo would look for a button that is not there. */
export function NoCallsNote({ isMeeting }: { isMeeting: boolean }) {
  return (
    <p className="border-b px-4 py-2 text-sm text-muted-foreground">
      This is a shared demo login, so it cannot join {isMeeting ? "meetings" : "calls"}.
      Use a login of your own.
    </p>
  )
}

/** Above the messages, while a call goes on that this person is not in. */
export function RoomBar({
  inChat,
  name,
  keyOf,
}: {
  inChat: InChat
  name: string
  /** The key from the invitation, when this device could open it. */
  keyOf: (roomId: string) => string | null
}) {
  const isBusy = useIsBusy()
  const room = useRoomOf(inChat)
  const current = useRoom((state) => state.call?.id)
  if (!room || current === room.id) return null
  const key = keyOf(room.id)
  const join = (video: boolean) =>
    key &&
    say(joinRoom(inChat.at, { id: room.id, chatId: inChat.chatId, name }, key, video))
  return (
    <div className="flex flex-wrap items-center gap-2 border-b bg-accent px-4 py-2 text-sm text-accent-foreground">
      <p className="flex-1">
        {room.people === 1 ? "One person is" : `${room.people} people are`} in a call
      </p>
      <Button size="sm" disabled={isBusy || !key} onClick={() => join(false)}>
        <PhoneIcon /> Join
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={isBusy || !key}
        onClick={() => join(true)}
      >
        <VideoIcon /> Join with camera
      </Button>
    </div>
  )
}
