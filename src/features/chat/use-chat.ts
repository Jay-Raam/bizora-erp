import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ChatHomeDocument, ChatUnreadDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChatLine } from "@/stores/chat-line"
import {
  markOf,
  openAll,
  openReactions,
  type ChatKey,
  type Home,
  type Me,
  type Message,
  type Opened,
  type OpenedReaction,
  type Chat,
} from "./chat-device"
import { hideIn, useWordFilter } from "./word-filter"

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

/** Somebody on the phone, for their photo. The list may not be loaded on this page. */
export function useCaller(personId: string) {
  const { at } = useWorkspace().settings
  return useApi(ChatHomeDocument, { at }).data?.chatHome.people.find(
    (person) => person.id === personId
  )
}

/** Who is typing in this chat now. */
export function useTyping(chatId: string | undefined): string[] {
  const typing = useChatLine((line) => line.typing)
  return [...typing].flatMap((who) => {
    const [chat, person] = who.split(" ")
    return chat === chatId ? [person] : []
  })
}

/** The texts of these messages, opened on this device. */
export function useOpened(
  chatId: string,
  messages: Message[],
  keys: ChatKey[],
  me: Me
): Record<string, Opened> {
  const opened =
    useQuery({
      queryKey: [
        "opened on this device",
        chatId,
        me.keysId,
        me.sets.size,
        messages.map((message) => `${message.id} ${markOf(message)}`),
        keys.length,
      ],
      queryFn: () => openAll(chatId, messages, keys, me),
      networkMode: "always",
      placeholderData: (before) => before,
      staleTime: Infinity,
      gcTime: 0,
    }).data ?? NOTHING
  const filter = useWordFilter()
  return useMemo(
    () =>
      Object.fromEntries(
        Object.entries(opened).map(([id, one]) => [id, hideIn(one, filter)])
      ),
    [opened, filter]
  )
}

const NO_REACTIONS: OpenedReaction[] = []

export function useReactions(
  chatId: string,
  reactions: Chat["reactions"],
  keys: ChatKey[],
  me: Me
): OpenedReaction[] {
  return (
    useQuery({
      queryKey: [
        "reactions opened on this device",
        chatId,
        me.keysId,
        me.sets.size,
        reactions.map((one) => `${one.messageId} ${markOf(one)}`),
        keys.length,
      ],
      queryFn: () => openReactions(chatId, reactions, keys, me),
      networkMode: "always",
      placeholderData: (before) => before,
      staleTime: Infinity,
      gcTime: 0,
    }).data ?? NO_REACTIONS
  )
}
