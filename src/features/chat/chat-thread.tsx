import { useEffect, useState } from "react"
import Link from "next/link"
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { ArrowLeftIcon, SendHorizontalIcon, XIcon } from "lucide-react"
import { LoadError } from "@/components/common/load-error"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ChatDocument,
  DeleteChatMessageDocument,
  MarkChatReadDocument,
  StartChatDocument,
} from "@/graphql/generated/graphql"
import { ApiError, callApi } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { LONGEST_MESSAGE, type MessageContent } from "@/shared/chat/chat.schema"
import { formatDate, todayInIndia } from "@/shared/dates"
import { dayOf, formatMoment } from "@/shared/moments"
import { useChatLine } from "@/stores/chat-line"
import { sendContent, type Home, type Me, type Message } from "./chat-device"
import { PersonAvatar } from "./chat-list"
import { EncryptionNote } from "./encryption-note"
import { MessageBubble, WaitingBubble, type Tick } from "./message-bubble"
import { describeOpened } from "./message-text"
import { useIsOnline, useIsTyping, useNewsEvery, useOpened } from "./use-chat"

type Person = Home["people"][number]
type Common = {
  personId: string
  person: Person | null
  me: Me
  adminKey: NonNullable<Home["adminKey"]>
}

/** The chat with one person. It is made the first time somebody opens it. */
export function ChatThread({ chatId, ...rest }: Common & { chatId: string | null }) {
  const { at } = useWorkspace().settings
  const { personId, person } = rest
  const isPossible = person?.ready ?? false
  const started = useApi(
    StartChatDocument,
    { at, personId },
    { enabled: chatId === null && isPossible }
  )
  const id = chatId ?? started.data?.startChat
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ThreadHeader person={person} chatId={id} />
      {id ? (
        <Messages chatId={id} {...rest} />
      ) : started.isError ? (
        <div className="p-4">
          <LoadError error={started.error} onRetry={() => started.refetch()} />
        </div>
      ) : (
        <p className="m-auto max-w-xs p-6 text-center text-sm text-muted-foreground">
          {isPossible
            ? "Opening"
            : person
              ? `${person.name} has not opened chat yet. You can write as soon as they have chosen a chat PIN.`
              : "This person is not in the team."}
        </p>
      )}
    </div>
  )
}

function ThreadHeader({
  person,
  chatId,
}: {
  person: Person | null
  chatId: string | undefined
}) {
  const { basePath } = useWorkspace()
  const online = useIsOnline(person)
  const isTyping = useIsTyping(chatId, person?.id ?? "")
  const name = person?.name ?? "Someone who left"
  return (
    <header className="flex shrink-0 items-center gap-3 border-b px-3 py-2.5 md:px-4">
      <Button variant="ghost" size="icon" asChild className="-ml-1 md:hidden">
        <Link href={`${basePath}/chat`} aria-label="Back to all chats">
          <ArrowLeftIcon />
        </Link>
      </Button>
      <PersonAvatar name={name} online={online} />
      <div className="min-w-0">
        <h2 className="truncate font-medium">{name}</h2>
        <p className="truncate text-xs text-muted-foreground" aria-live="polite">
          {isTyping
            ? "typing…"
            : online
              ? "Online"
              : person?.seenAt
                ? `Last seen ${formatMoment(person.seenAt)}`
                : "Offline"}
        </p>
      </div>
    </header>
  )
}

type Waiting = { clientId: string; content: MessageContent; failed: string | null }

function Messages({
  chatId,
  personId,
  person,
  me,
  adminKey,
}: Common & { chatId: string }) {
  const { user, settings } = useWorkspace()
  const { at } = settings
  const queries = useQueryClient()
  const tell = useChatLine((line) => line.tell)
  const [waiting, setWaiting] = useState<Waiting[]>([])
  const [replyTo, setReplyTo] = useState<MessageContent["replyTo"]>()
  const query = useInfiniteQuery({
    queryKey: ["Chat", at, chatId],
    queryFn: async ({ pageParam }) =>
      (await callApi(ChatDocument, { at, id: chatId, before: pageParam })).chat,
    initialPageParam: null as string | null,
    getNextPageParam: (page) => (page.hasMore ? page.messages.at(-1)!.id : null),
    refetchInterval: useNewsEvery(),
  })
  const pages = query.data?.pages ?? []
  const messages = pages.flatMap((page) => page.messages).toReversed()
  const opened = useOpened(chatId, messages, pages[0]?.keys ?? [], me)
  const other = pages[0]?.others[0]
  const newest = messages.at(-1)?.id

  // Looking at the chat is what reads it.
  const lastOfTheirs = messages.findLast((message) => message.senderId === personId)?.id
  useEffect(() => {
    if (!lastOfTheirs || document.visibilityState !== "visible") return
    callApi(MarkChatReadDocument, { at, id: chatId, to: lastOfTheirs })
      .then(() => {
        tell({ type: "progress", chat: chatId, to: [personId] })
        return Promise.all([
          queries.invalidateQueries({ queryKey: ["ChatHome"] }),
          queries.invalidateQueries({ queryKey: ["ChatUnread"] }),
        ])
      })
      // Tried again with the next message, or when the chat is opened again.
      .catch(() => {})
    // Only a new message changes anything, not a new object for the same place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastOfTheirs, chatId])

  const send = useMutation({
    // One after the other, so that they arrive in the order they were written.
    scope: { id: chatId },
    mutationFn: ({ clientId, content }: Waiting) =>
      sendContent(at, chatId, clientId, content, adminKey, me),
    onSuccess: () => {
      tell({ type: "news", chat: chatId, to: [personId] })
      return Promise.all([
        queries.invalidateQueries({ queryKey: ["Chat", at, chatId] }),
        queries.invalidateQueries({ queryKey: ["ChatHome"] }),
      ])
    },
    onError: (error, { clientId }) =>
      setWaiting((all) =>
        all.map((one) =>
          one.clientId === clientId ? { ...one, failed: whyNotSent(error) } : one
        )
      ),
  })
  const remove = useChange(DeleteChatMessageDocument, "Message deleted")

  const start = (one: Waiting) => {
    setWaiting((all) => [...all.filter((old) => old.clientId !== one.clientId), one])
    send.mutate(one)
  }
  const arrived = new Set(messages.map((message) => message.clientId))
  const stillWaiting = waiting.filter((one) => !arrived.has(one.clientId))

  const tickOf = (message: Message): Tick | null =>
    message.senderId === personId
      ? null
      : other?.readTo && message.id <= other.readTo
        ? "read"
        : other?.deliveredTo && message.id <= other.deliveredTo
          ? "delivered"
          : "sent"
  const authorOf = (message: Message) =>
    message.senderId === personId ? (person?.name ?? "Someone who left") : user.name

  if (query.isError && !query.data)
    return (
      <div className="p-4">
        <LoadError error={query.error} onRetry={() => query.refetch()} />
      </div>
    )
  return (
    <>
      {/* Turned around, so that the newest message stays in view without any scrolling code. */}
      <div
        role="log"
        aria-label="Messages"
        tabIndex={0}
        className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <div className="flex flex-col gap-1.5 p-3 md:p-4">
          <div className="mb-3">
            <EncryptionNote />
          </div>
          {query.isPending && <Spinner className="mx-auto" />}
          {query.hasNextPage && (
            <Button
              variant="outline"
              size="sm"
              className="mx-auto mb-2"
              disabled={query.isFetchingNextPage}
              onClick={() => query.fetchNextPage()}
            >
              Show earlier messages
            </Button>
          )}
          {messages.map((message, index) => {
            const day = dayOf(message.sentAt)
            const isNewDay = index === 0 || dayOf(messages[index - 1].sentAt) !== day
            const content = opened[message.id]
            return (
              <div key={message.id} className="contents">
                {isNewDay && (
                  <p className="my-3 text-center text-xs font-medium text-muted-foreground">
                    {day === todayInIndia() ? "Today" : formatDate(day)}
                  </p>
                )}
                <MessageBubble
                  author={authorOf(message)}
                  sentAt={message.sentAt}
                  opened={content}
                  tick={tickOf(message)}
                  onReply={() =>
                    setReplyTo({
                      author: authorOf(message),
                      text: describeOpened(content).slice(0, 200),
                    })
                  }
                  onDelete={() =>
                    remove.mutate(
                      { at, id: message.id },
                      {
                        onSuccess: () =>
                          tell({ type: "progress", chat: chatId, to: [personId] }),
                      }
                    )
                  }
                />
              </div>
            )
          })}
          {stillWaiting.map((one) => (
            <WaitingBubble
              key={one.clientId}
              content={one.content}
              failed={one.failed}
              onRetry={() => start({ ...one, failed: null })}
            />
          ))}
          {newest === undefined && stillWaiting.length === 0 && query.isSuccess && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No messages yet. Write the first one.
            </p>
          )}
        </div>
      </div>
      {person?.ready ? (
        <Composer
          to={person.name}
          replyTo={replyTo}
          onCancelReply={() => setReplyTo(undefined)}
          onTyping={() => tell({ type: "typing", chat: chatId, to: [personId] })}
          onSend={(text) => {
            start({
              clientId: crypto.randomUUID(),
              content: { text, ...(replyTo && { replyTo }) },
              failed: null,
            })
            setReplyTo(undefined)
          }}
        />
      ) : (
        <p className="border-t p-4 text-center text-sm text-muted-foreground">
          {person
            ? `${person.name} has to choose a chat PIN first.`
            : "This person left the team, so you can only read here."}
        </p>
      )}
    </>
  )
}

const whyNotSent = (error: unknown) =>
  error instanceof ApiError ? error.message : "Something went wrong on this device."

function Composer({
  to,
  replyTo,
  onCancelReply,
  onTyping,
  onSend,
}: {
  to: string
  replyTo: MessageContent["replyTo"]
  onCancelReply: () => void
  onTyping: () => void
  onSend: (text: string) => void
}) {
  const [text, setText] = useState("")
  const [toldAt, setToldAt] = useState(-3_000)
  const submit = () => {
    if (text.trim() === "") return
    onSend(text.trim())
    setText("")
    setToldAt(-3_000)
  }
  return (
    <form
      className="shrink-0 border-t p-2 md:p-3"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      {replyTo && (
        <div className="mb-2 flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
          <div className="min-w-0 flex-1">
            <p className="font-medium">Reply to {replyTo.author}</p>
            <p className="truncate text-muted-foreground">{replyTo.text}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Do not reply to it"
            onClick={onCancelReply}
          >
            <XIcon />
          </Button>
        </div>
      )}
      <div className="flex items-end gap-2">
        <Textarea
          aria-label={`Message to ${to}`}
          placeholder="Write a message"
          rows={1}
          maxLength={LONGEST_MESSAGE}
          className="max-h-40 min-h-9 flex-1 resize-none py-1.5"
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            // The other side shows it for five seconds.
            if (event.target.value === "" || event.timeStamp - toldAt < 3_000) return
            setToldAt(event.timeStamp)
            onTyping()
          }}
          onKeyDown={(event) => {
            // Shift and Enter starts a new line. While a word is being composed, Enter ends it.
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing)
              return
            event.preventDefault()
            submit()
          }}
        />
        <Button
          type="submit"
          size="icon-lg"
          aria-label="Send"
          disabled={text.trim() === ""}
        >
          <SendHorizontalIcon />
        </Button>
      </div>
    </form>
  )
}
