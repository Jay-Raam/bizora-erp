import { useQueryClient } from "@tanstack/react-query"
import { PhoneIcon, VideoIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { useCall } from "@/stores/call"
import { useChatLine } from "@/stores/chat-line"
import type { InChat, Person } from "../chat-device"
import { startCall } from "./engine"

/** Only with the relay, because the two devices have to find each other first. */
export function CallButtons({ person, inChat }: { person: Person; inChat: InChat }) {
  const queries = useQueryClient()
  const isOpen = useChatLine((line) => line.isOpen)
  const isBusy = useCall((state) => state.phase !== "none")
  if (!isOpen) return null
  const start = async (video: boolean) => {
    const { chatId } = inChat
    const problem = await startCall(
      { chatId, personId: person.id, name: person.name, video },
      inChat,
      () => {
        useChatLine.getState().tell({ type: "news", chat: chatId, to: [person.id] })
        void queries.invalidateQueries({ queryKey: ["Chat"] })
        void queries.invalidateQueries({ queryKey: ["ChatHome"] })
      }
    )
    if (problem) toast.error(problem)
  }
  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Call ${person.name}`}
        disabled={isBusy}
        onClick={() => start(false)}
      >
        <PhoneIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`Video call with ${person.name}`}
        disabled={isBusy}
        onClick={() => start(true)}
      >
        <VideoIcon />
      </Button>
    </>
  )
}
