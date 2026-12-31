import { useQuery } from "@tanstack/react-query"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ChatHomeDocument, ChatUnreadDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChatLine } from "@/stores/chat-line"
import {
  openAll,
  type ChatKey,
  type Home,
  type Me,
  type Message,
  type Opened,
} from "./chat-device"

/** How often an open chat asks for news. With the relay it hears of them, and this is a spare. */
export const useNewsEvery = () => (useChatLine((line) => line.isOpen) ? 60_000 : 4_000)

export function useUnreadChats(): number {
  const { at } = useWorkspace().settings
  return (
    useApi(ChatUnreadDocument, { at }, { refetchInterval: 30_000 }).data?.chatUnread ?? 0
  )
}

export function useChatHome() {
  const { at } = useWorkspace().settings
  return useApi(ChatHomeDocument, { at }, { refetchInterval: useNewsEvery() })
}

const NOTHING: Record<string, Opened> = {}

/** With the relay it is known at once, otherwise from the last time they asked for news. */
export function useIsOnline(person: Home["people"][number] | null | undefined): boolean {
  const { isOpen, here } = useChatLine()
  if (!person) return false
  return isOpen ? here.has(person.id) : person.online
}

export const useIsTyping = (chatId: string | undefined, personId: string) =>
  useChatLine((line) => line.typing.has(`${chatId} ${personId}`))

/** The texts of these messages, opened on this device. */
export function useOpened(
  chatId: string,
  messages: Message[],
  keys: ChatKey[],
  me: Me
): Record<string, Opened> {
  return (
    useQuery({
      queryKey: [
        "opened on this device",
        chatId,
        me.keysId,
        messages.map(({ id, sealed }) => (sealed === null ? `${id} gone` : id)),
        keys.length,
      ],
      queryFn: () => openAll(chatId, messages, keys, me),
      networkMode: "always",
      placeholderData: (before) => before,
      staleTime: Infinity,
      gcTime: 0,
    }).data ?? NOTHING
  )
}
