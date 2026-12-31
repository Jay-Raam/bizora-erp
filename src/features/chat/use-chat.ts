import { useQuery } from "@tanstack/react-query"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ChatHomeDocument, ChatUnreadDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { openAll, type ChatKey, type Me, type Message, type Opened } from "./chat-device"

/** How often an open chat asks for news. A hidden tab does not ask. */
export const NEWS_EVERY = 4_000

export function useUnreadChats(): number {
  const { at } = useWorkspace().settings
  return (
    useApi(ChatUnreadDocument, { at }, { refetchInterval: 30_000 }).data?.chatUnread ?? 0
  )
}

export function useChatHome() {
  const { at } = useWorkspace().settings
  return useApi(ChatHomeDocument, { at }, { refetchInterval: NEWS_EVERY })
}

const NOTHING: Record<string, Opened> = {}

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
