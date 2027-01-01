"use client"

import { useEffect, useEffectEvent } from "react"
import { useRouter } from "next/navigation"
import { useQueryClient, type QueryClient } from "@tanstack/react-query"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ChatLineDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useChatLine } from "@/stores/chat-line"
import { hearCall } from "./calls/incoming"
import type { Place } from "./chat-device"
import { readMyKeys } from "./my-keys"
import { popUp } from "./pop-up"

type News =
  | { type: "here"; users: string[] }
  | { type: "came" | "left"; user: string }
  | { type: "typing" | "news" | "progress"; chat: string; from: string }
  | { type: "call"; chat: string; from: string; sealed: string }

const TYPING_LASTS = 5_000
const FIRST_WAIT = 1_000
const KEYS_AFTER = 1_500
const LONGEST_WAIT = 60_000
/** Notices a line that broke without a word, as phones and Wi-Fi do. */
const PING_EVERY = 25_000
/** The relay ends a visit after an hour. This is earlier, so that nothing is missed. */
const NEW_LINE_AFTER = 50 * 60_000

const change = useChatLine.setState
const CLOSED = { isOpen: false, here: new Set<string>(), typing: new Set<string>() }

/** Keeps the line to the relay open on every page. Draws nothing. */
export function ChatLine() {
  const { basePath, settings } = useWorkspace()
  const { organisation } = settings.at
  const queries = useQueryClient()
  const router = useRouter()
  // The newest one, without opening the line again when the branch changes.
  const open = useEffectEvent((address: string) =>
    router.push(`${basePath}/chat?${address}`)
  )
  useEffect(
    () => keepOpen({ organisation }, queries, (address) => open(address)),
    [organisation, queries]
  )
  // So that others can write to somebody who never opened the chat. Not before the page is there.
  useEffect(() => {
    const later = setTimeout(
      () => void readMyKeys({ organisation }).catch(() => {}),
      KEYS_AFTER
    )
    return () => clearTimeout(later)
  }, [organisation])
  return null
}

/** Opens the line again whenever it breaks, a little later each time. */
function keepOpen(
  at: Place,
  queries: QueryClient,
  openChat: (address: string) => void
): () => void {
  let stopped = false
  let line: WebSocket | null = null
  let again: ReturnType<typeof setTimeout> | undefined
  let wait = FIRST_WAIT
  const endings = new Map<string, ReturnType<typeof setTimeout>>()

  const setTyping = (who: string, isTyping: boolean) => {
    clearTimeout(endings.get(who))
    endings.delete(who)
    if (isTyping)
      endings.set(
        who,
        setTimeout(() => setTyping(who, false), TYPING_LASTS)
      )
    change(({ typing }) => {
      const next = new Set(typing)
      if (isTyping) next.add(who)
      else next.delete(who)
      return { typing: next }
    })
  }

  const hear = async (news: News) => {
    if (news.type === "here") return change({ here: new Set(news.users) })
    if ("user" in news)
      return change(({ here }) => {
        const next = new Set(here)
        if (news.type === "came") next.add(news.user)
        else next.delete(news.user)
        return { here: next }
      })
    if (news.type === "call")
      return hearCall(at, news, queries, (chat, person) => {
        useChatLine.getState().tell({ type: "news", chat, to: [person] })
        void askAgain(queries)
      })
    const who = `${news.chat} ${news.from}`
    if (news.type === "typing") return setTyping(who, true)
    if (news.type === "news") setTyping(who, false)
    await askAgain(queries)
    if (news.type === "news") popUp(at, news.chat, queries, openChat).catch(() => {})
    // It has arrived here now, which is the second tick on the other side.
    if (news.type === "news")
      useChatLine.getState().tell({ type: "progress", chat: news.chat, to: [news.from] })
  }

  const open = async () => {
    clearTimeout(again)
    const answer = await callApi(ChatLineDocument, { at }).catch(() => undefined)
    if (stopped) return
    if (answer?.chatLine === null) return // This installation has no relay.
    if (!answer) return later()
    const { url, ticket } = answer.chatLine!
    const socket = new WebSocket(url, ["bizora", ticket])
    line = socket
    let heard = true
    const pings = setInterval(() => {
      if (!heard) return socket.close()
      heard = false
      if (socket.readyState === WebSocket.OPEN) socket.send("ping")
    }, PING_EVERY)
    const renew = setTimeout(() => socket.close(), NEW_LINE_AFTER)
    socket.onopen = () => {
      wait = FIRST_WAIT
      change({
        isOpen: true,
        tell: (note) => {
          if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(note))
        },
      })
      // Whatever came while there was no line.
      void askAgain(queries)
    }
    socket.onmessage = ({ data }) => {
      heard = true
      if (data !== "pong") hear(JSON.parse(data as string) as News).catch(() => {})
    }
    socket.onclose = () => {
      clearInterval(pings)
      clearTimeout(renew)
      if (line !== socket) return
      line = null
      change({ ...CLOSED, tell: () => {} })
      if (!stopped) later()
    }
  }
  const later = () => {
    clearTimeout(again)
    again = setTimeout(open, wait)
    wait = Math.min(wait * 2, LONGEST_WAIT)
  }
  const now = () => {
    if (line === null && document.visibilityState === "visible") void open()
  }

  void open()
  window.addEventListener("online", now)
  return () => {
    stopped = true
    clearTimeout(again)
    for (const ending of endings.values()) clearTimeout(ending)
    window.removeEventListener("online", now)
    line?.close()
    line = null
    change({ ...CLOSED, tell: () => {} })
  }
}

const askAgain = (queries: QueryClient) =>
  Promise.all(
    ["Chat", "ChatHome", "ChatUnread"].map((name) =>
      // Also in a tab that is hidden now, so that its number is right.
      queries.invalidateQueries({ queryKey: [name] })
    )
  )
