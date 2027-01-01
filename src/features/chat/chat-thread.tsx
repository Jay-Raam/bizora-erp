import { useEffect, useState } from "react"
import Link from "next/link"
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import {
  ArrowLeftIcon,
  BellIcon,
  BellOffIcon,
  EllipsisVerticalIcon,
  InfoIcon,
  LockIcon,
  LockOpenIcon,
  PinIcon,
  PinOffIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { toast } from "sonner"
import { LoadError } from "@/components/common/load-error"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ArrangeChatDocument,
  ChatDocument,
  DeleteChatMessageDocument,
  MarkChatReadDocument,
  StartChatDocument,
} from "@/graphql/generated/graphql"
import { ApiError, callApi, messageOf } from "@/lib/api"
import { clearNotices } from "@/lib/push"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { useNow } from "@/lib/use-now"
import {
  EDIT_MINUTES,
  type MessageContent,
  type Reaction,
} from "@/shared/chat/chat.schema"
import { formatDate, todayInIndia } from "@/shared/dates"
import { dayOf, formatMoment } from "@/shared/moments"
import { useChatLine } from "@/stores/chat-line"
import { openLock, showSecurity } from "@/stores/chat-lock"
import { describeAvailability } from "./availability"
import type { Attached } from "./attachments"
import { CallButtons } from "./calls/call-buttons"
import { NoCallsNote, RoomBar, RoomButtons } from "./calls/room-buttons"
import { sendFile, sendPhoto, sendVoice, type Recording } from "./chat-files"
import { GroupAvatar, PersonAvatar } from "./chat-avatar"
import {
  changeContent,
  sendContent,
  sendReaction,
  type Entry,
  type Home,
  type InChat,
  type Me,
  type Message,
  type Person,
} from "./chat-device"
import { Composer } from "./composer"
import { EncryptionNote } from "./encryption-note"
import { GroupSheet, PersonSheet } from "./info-sheet"
import { MeetingBar } from "./meetings/meeting-bar"
import { MessageBubble, WaitingBubble, type Tick } from "./message-bubble"
import { describeContent, describeNote, describeOpened } from "./message-text"
import { ReportDialog } from "./report-dialog"
import { useIsOnline, useNewsEvery, useOpened, useReactions, useTyping } from "./use-chat"

type Common = {
  home: Home
  me: Me
  adminKey: NonNullable<Home["adminKey"]>
}

/** The chat with one person. It is made the first time somebody opens it. */
export function DirectThread({ personId, ...rest }: Common & { personId: string }) {
  const { at } = useWorkspace().settings
  const { home } = rest
  const person = home.people.find((one) => one.id === personId) ?? null
  const entry = home.chats.find((chat) => chat.personId === personId)
  const isPossible = person?.ready ?? false
  const started = useApi(
    StartChatDocument,
    { at, personId },
    { enabled: entry === undefined && isPossible }
  )
  const id = entry?.id ?? started.data?.startChat
  if (id)
    return (
      <Thread
        chatId={id}
        entry={entry}
        person={person}
        closed={
          person === null
            ? "This person left the team, so you can only read here."
            : person.ready
              ? null
              : `${person.name} has to open Bizora once first.`
        }
        {...rest}
      />
    )
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Header person={person} />
      {started.isError ? (
        <div className="p-4">
          <LoadError error={started.error} onRetry={() => started.refetch()} />
        </div>
      ) : (
        <Middle>
          {isPossible
            ? "Opening"
            : person
              ? `${person.name} has not opened Bizora since there is a chat. You can write as soon as they have.`
              : "This person is not in the team."}
        </Middle>
      )}
    </div>
  )
}

export function GroupThread({ groupId, ...rest }: Common & { groupId: string }) {
  const entry = rest.home.chats.find((chat) => chat.id === groupId)
  if (!entry)
    return (
      <div className="flex h-full min-h-0 flex-col">
        <Header person={null} title="Group" />
        <Middle>You are not in this group.</Middle>
      </div>
    )
  return <Thread chatId={groupId} entry={entry} person={null} closed={null} {...rest} />
}

const Middle = ({ children }: { children: React.ReactNode }) => (
  <p className="m-auto max-w-xs p-6 text-center text-sm text-muted-foreground">
    {children}
  </p>
)

function Header({
  person,
  title,
  kind,
  status,
  onInfo,
  children,
}: {
  /** Empty for a group, and for somebody who left. */
  person: Person | null
  title?: string
  kind?: string
  status?: string
  onInfo?: () => void
  children?: React.ReactNode
}) {
  const { basePath } = useWorkspace()
  const online = useIsOnline(person)
  const name = title ?? person?.name ?? "Someone who left"
  const words =
    status ??
    ((person && describeAvailability(person)) ||
      (online
        ? "Online"
        : person?.seenAt
          ? `Last seen ${formatMoment(person.seenAt)}`
          : title
            ? ""
            : "Offline"))
  return (
    <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2.5 md:px-4">
      <Button variant="ghost" size="icon" asChild className="-ml-1 md:hidden">
        <Link href={`${basePath}/chat`} aria-label="Back to all chats">
          <ArrowLeftIcon />
        </Link>
      </Button>
      {title ? <GroupAvatar kind={kind} /> : <PersonAvatar person={person} />}
      <div className="ml-1 min-w-0 flex-1">
        <h2 className="truncate font-medium">{name}</h2>
        <p className="truncate text-xs text-muted-foreground" aria-live="polite">
          {words}
        </p>
      </div>
      {children}
      {onInfo && (
        <Button variant="ghost" size="icon" aria-label={`About ${name}`} onClick={onInfo}>
          <InfoIcon />
        </Button>
      )}
    </header>
  )
}

type Waiting = {
  clientId: string
  /** Shown until it has arrived. */
  words: string
  /** Sends the file first, when there is one. */
  prepare: () => Promise<MessageContent>
  failed: string | null
}

function Thread({
  chatId,
  entry,
  person,
  closed: whyClosed,
  home,
  me,
  adminKey,
}: Common & {
  chatId: string
  /** Not there before the first message. */
  entry: Entry | undefined
  person: Person | null
  /** Why nobody can write here. */
  closed: string | null
}) {
  const { user, settings } = useWorkspace()
  const { at } = settings
  const queries = useQueryClient()
  const now = useNow()
  const tell = useChatLine((line) => line.tell)
  const typing = useTyping(chatId)
  const [waiting, setWaiting] = useState<Waiting[]>([])
  const [replyTo, setReplyTo] = useState<MessageContent["replyTo"]>()
  const [editing, setEditing] = useState<{ message: Message; text: string } | null>(null)
  const [search, setSearch] = useState<string | null>(null)
  const [showsInfo, setShowsInfo] = useState(false)
  const [reporting, setReporting] = useState<string | null>(null)
  const isGroup = entry !== undefined && entry.kind !== "direct"
  const isMeeting = entry?.kind === "meeting"
  const myId = home.me?.id ?? ""

  const query = useInfiniteQuery({
    queryKey: ["Chat", at, chatId],
    queryFn: async ({ pageParam }) =>
      (await callApi(ChatDocument, { at, id: chatId, before: pageParam })).chat,
    initialPageParam: null as string | null,
    getNextPageParam: (page) => (page.hasMore ? page.messages.at(-1)!.id : null),
    refetchInterval: useNewsEvery(),
  })
  const closed =
    whyClosed ??
    (home.stoppedUntil
      ? `You can only read until ${formatMoment(home.stoppedUntil)}. The owner of your company decided that.`
      : null) ??
    (query.data?.pages[0]?.mayWrite === false
      ? "Only chosen people write here. You can react to what they write."
      : null)
  const { hasNextPage, isFetching, fetchNextPage } = query
  const pages = query.data?.pages ?? []
  const [first] = pages
  const messages = pages.flatMap((page) => page.messages).toReversed()
  const opened = useOpened(chatId, messages, first?.keys ?? [], me)
  const reactions = useReactions(
    chatId,
    pages.flatMap((page) => page.reactions),
    first?.keys ?? [],
    me
  )
  const others = (first?.members ?? []).filter((member) => member.userId !== myId)
  const to = others.map((member) => member.userId)

  const nameOf = (id: string) =>
    id === myId
      ? user.name
      : (home.people.find((one) => one.id === id)?.name ?? "Someone who left")

  // Looking at the chat is what reads it.
  const lastOfTheirs = messages.findLast((message) => message.senderId !== myId)?.id
  useEffect(() => {
    if (!lastOfTheirs || document.visibilityState !== "visible") return
    callApi(MarkChatReadDocument, { at, id: chatId, to: lastOfTheirs })
      .then(() => {
        tell({ type: "progress", chat: chatId, to })
        clearNotices(chatId).catch(() => {})
        toast.dismiss(`chat ${chatId}`)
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

  // The server cannot search in what it cannot read. So everything is fetched and searched here.
  const isSearching = search !== null && search.trim() !== ""
  useEffect(() => {
    if (isSearching && hasNextPage && !isFetching) void fetchNextPage()
  }, [isSearching, hasNextPage, isFetching, fetchNextPage])

  const inChat: InChat = { at, chatId, adminKey, me }
  const loadAgain = () =>
    Promise.all([
      queries.invalidateQueries({ queryKey: ["Chat", at, chatId] }),
      queries.invalidateQueries({ queryKey: ["ChatHome"] }),
    ])
  const send = useMutation({
    // One after the other, so that they arrive in the order they were written.
    scope: { id: chatId },
    mutationFn: async ({ clientId, prepare }: Waiting) =>
      sendContent(inChat, clientId, await prepare()),
    onSuccess: () => {
      tell({ type: "news", chat: chatId, to })
      return loadAgain()
    },
    onError: (error, { clientId }) =>
      setWaiting((all) =>
        all.map((one) =>
          one.clientId === clientId ? { ...one, failed: whyNotSent(error) } : one
        )
      ),
  })
  /** Changes to a message that is there already. */
  const change = useMutation({
    scope: { id: chatId },
    mutationFn: (work: () => Promise<unknown>) => work(),
    onSuccess: () => {
      tell({ type: "progress", chat: chatId, to })
      return loadAgain()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  const remove = useChange(DeleteChatMessageDocument, "Message deleted")

  const start = (one: Waiting) => {
    setWaiting((all) => [...all.filter((old) => old.clientId !== one.clientId), one])
    send.mutate(one)
  }
  const react = (messageId: string, emoji: Reaction) => {
    const isSame = reactions.some(
      (one) => one.messageId === messageId && one.userId === myId && one.emoji === emoji
    )
    change.mutate(() => sendReaction(inChat, messageId, isSame ? null : emoji))
  }
  const sendOne = (words: string, prepare: () => Promise<MessageContent>) =>
    start({ clientId: crypto.randomUUID(), words, prepare, failed: null })
  const submit = (text: string, attached: Attached[]) => {
    if (editing) {
      const { message } = editing
      const before = opened[message.id]
      if (before?.state !== "open") return
      change.mutate(() => changeContent(inChat, message, { ...before.content, text }))
      setEditing(null)
      return
    }
    const about = replyTo && { replyTo }
    if (attached.length === 0) sendOne(text, async () => ({ text, ...about }))
    // One message for each. The text goes with the first.
    attached.forEach((one, index) => {
      const words = index === 0 ? text : ""
      const rest = { text: words, ...(index === 0 && about) }
      if (one.kind === "record") {
        const { record } = one
        return sendOne(describeContent({ text: words, record }), async () => ({
          ...rest,
          record,
        }))
      }
      const { file } = one
      const upload = once(() =>
        one.kind === "photo" ? sendPhoto(at, chatId, file) : sendFile(at, chatId, file)
      )
      sendOne([file.name, words].filter(Boolean).join("\n"), async () => ({
        ...rest,
        file: await upload(),
      }))
    })
    setReplyTo(undefined)
  }
  const sayVoice = (recording: Recording) => {
    const upload = once(() => sendVoice(at, chatId, recording))
    sendOne("Voice note", async () => ({ text: "", file: await upload() }))
  }

  const arrived = new Set(messages.map((message) => message.clientId))
  const stillWaiting = waiting.filter((one) => !arrived.has(one.clientId))
  const isUpTo = (mark: string | null, id: string) => mark !== null && id <= mark
  /** In a group a message counts as read when everybody has read it. */
  const tickOf = (message: Message): Tick | null =>
    message.senderId !== myId
      ? null
      : others.length === 0
        ? "sent"
        : others.every((one) => isUpTo(one.readTo, message.id))
          ? "read"
          : others.every((one) => isUpTo(one.deliveredTo, message.id))
            ? "delivered"
            : "sent"
  const mayEdit = (message: Message) =>
    message.senderId === myId &&
    textOf(message) !== "" &&
    now - Date.parse(message.sentAt) < (EDIT_MINUTES - 1) * 60_000
  const textOf = (message: Message) => {
    const one = opened[message.id]
    return one?.state === "open" ? one.content.text : ""
  }
  const shown = isSearching
    ? messages.filter((message) =>
        [textOf(message), describeOpened(opened[message.id])]
          .join(" ")
          .toLowerCase()
          .includes(search.trim().toLowerCase())
      )
    : messages

  const status =
    typing.length > 0
      ? isGroup
        ? `${nameOf(typing[0])} is typing…`
        : "typing…"
      : isGroup
        ? ["You", ...to.map(nameOf)].join(", ")
        : undefined
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Header
        person={person}
        title={isGroup ? entry.name : undefined}
        kind={entry?.kind}
        status={status}
        onInfo={isGroup || person ? () => setShowsInfo(true) : undefined}
      >
        {person?.ready && !home.isDemo && (
          <CallButtons person={person} inChat={inChat} hasRooms={home.hasRooms} />
        )}
        {isGroup && !isMeeting && home.hasRooms && closed === null && (
          <RoomButtons inChat={inChat} name={entry.name} to={to} />
        )}
        {entry && (
          <ThreadMenu
            entry={entry}
            hasPin={home.pin !== null}
            isDemo={home.isDemo}
            onSearch={() => setSearch((old) => old ?? "")}
          />
        )}
      </Header>
      {entry && isMeeting && (
        <MeetingBar
          entry={entry}
          home={home}
          inChat={inChat}
          to={to}
          mayChange={first?.iAmAdmin ?? false}
        />
      )}
      {isGroup && home.isDemo && (entry.kind === "group" || isMeeting) && (
        <NoCallsNote isMeeting={isMeeting} />
      )}
      {entry && home.hasRooms && (
        <RoomBar
          inChat={inChat}
          name={entry.name}
          keyOf={(roomId) => {
            for (const one of Object.values(opened))
              if (one.state === "open" && one.content.call?.room?.id === roomId)
                return one.content.call.room.key
            return null
          }}
        />
      )}
      {search !== null && (
        <div className="flex items-center gap-2 border-b p-2">
          <Input
            type="search"
            autoFocus
            aria-label="Search in this chat"
            placeholder="Search in this chat"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <span className="shrink-0 text-sm text-muted-foreground" aria-live="polite">
            {isSearching && (hasNextPage ? "Searching" : `${shown.length} found`)}
          </span>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Close search"
            onClick={() => setSearch(null)}
          >
            <XIcon />
          </Button>
        </div>
      )}
      {query.isError && !query.data ? (
        <div className="p-4">
          <LoadError error={query.error} onRetry={() => query.refetch()} />
        </div>
      ) : (
        // Turned around, so that the newest message stays in view without any scrolling code.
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
            {hasNextPage && !isSearching && (
              <Button
                variant="outline"
                size="sm"
                className="mx-auto mb-2"
                disabled={query.isFetchingNextPage}
                onClick={() => fetchNextPage()}
              >
                Show earlier messages
              </Button>
            )}
            {shown.map((message, index) => {
              const day = dayOf(message.sentAt)
              const before = shown[index - 1]
              const isNewDay = !before || dayOf(before.sentAt) !== day
              const content = opened[message.id]
              return (
                <div key={message.id} className="contents">
                  {isNewDay && (
                    <p className="my-3 text-center text-xs font-medium text-muted-foreground">
                      {day === todayInIndia() ? "Today" : formatDate(day)}
                    </p>
                  )}
                  {message.note ? (
                    <p className="my-1 text-center text-xs text-balance text-muted-foreground">
                      {describeNote(message, nameOf, isMeeting ? "meeting" : "group")}
                    </p>
                  ) : (
                    <MessageBubble
                      author={nameOf(message.senderId)}
                      showsAuthor={
                        isGroup &&
                        message.senderId !== myId &&
                        (isNewDay ||
                          before.note !== null ||
                          before.senderId !== message.senderId)
                      }
                      sentAt={message.sentAt}
                      isEdited={message.editedAt !== null}
                      opened={content}
                      tick={tickOf(message)}
                      reactions={reactions
                        .filter((one) => one.messageId === message.id)
                        .map((one) => ({
                          emoji: one.emoji,
                          name: nameOf(one.userId),
                          isMine: one.userId === myId,
                        }))}
                      actions={{
                        onReact: (emoji) => react(message.id, emoji),
                        onReply:
                          closed !== null
                            ? undefined
                            : () =>
                                setReplyTo({
                                  author: nameOf(message.senderId),
                                  text: describeOpened(content).slice(0, 200),
                                }),
                        onEdit: mayEdit(message)
                          ? () => setEditing({ message, text: textOf(message) })
                          : undefined,
                        onReport:
                          message.senderId === myId || home.isDemo
                            ? undefined
                            : () => setReporting(message.id),
                        onDelete: () =>
                          remove.mutate(
                            { at, id: message.id },
                            {
                              onSuccess: () =>
                                tell({ type: "progress", chat: chatId, to }),
                            }
                          ),
                      }}
                    />
                  )}
                </div>
              )
            })}
            {!isSearching &&
              stillWaiting.map((one) => (
                <WaitingBubble
                  key={one.clientId}
                  words={one.words}
                  failed={one.failed}
                  onRetry={() => start({ ...one, failed: null })}
                />
              ))}
            {messages.length + stillWaiting.length === 0 && query.isSuccess && (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No messages yet. Write the first one.
              </p>
            )}
          </div>
        </div>
      )}
      {closed === null ? (
        <Composer
          key={editing?.message.id ?? "new"}
          to={isGroup ? entry.name : (person?.name ?? "")}
          startWith={editing?.text}
          about={
            editing
              ? { title: "Change message", text: editing.text }
              : replyTo && { title: `Reply to ${replyTo.author}`, text: replyTo.text }
          }
          onCancel={() => {
            setEditing(null)
            setReplyTo(undefined)
          }}
          onTyping={() => tell({ type: "typing", chat: chatId, to })}
          onSend={submit}
          onVoice={sayVoice}
          maySendFiles={home.maySendFiles}
        />
      ) : (
        <p className="border-t p-4 text-center text-sm text-muted-foreground">{closed}</p>
      )}
      <ReportDialog messageId={reporting} onClose={() => setReporting(null)} />
      {isGroup ? (
        <GroupSheet
          entry={entry}
          chat={first}
          people={home.me ? [home.me, ...home.people] : home.people}
          myId={myId}
          open={showsInfo}
          onClose={() => setShowsInfo(false)}
        />
      ) : (
        person &&
        home.mine && (
          <PersonSheet
            person={person}
            chatId={chatId}
            mine={home.mine}
            open={showsInfo}
            onClose={() => setShowsInfo(false)}
          />
        )
      )}
    </div>
  )
}

/** Trying again does not send a file twice that arrived already. */
function once<Value>(work: () => Promise<Value>): () => Promise<Value> {
  let done: Value | undefined
  return async () => (done ??= await work())
}

const whyNotSent = (error: unknown) =>
  error instanceof ApiError ? error.message : "Something went wrong on this device."

function ThreadMenu({
  entry,
  hasPin,
  isDemo,
  onSearch,
}: {
  entry: Entry
  hasPin: boolean
  isDemo: boolean
  onSearch: () => void
}) {
  const { at } = useWorkspace().settings
  const { id, pinned, muted, locked } = entry
  const arrange = useChange(ArrangeChatDocument, "Saved")
  const set = (values: { pinned?: boolean; muted?: boolean; locked?: boolean }) =>
    arrange.mutate({ at, id, pinned, muted, locked, ...values })
  const switchLock = () => {
    if (!hasPin) return showSecurity(true)
    // Not in front of somebody who is in it now.
    openLock(id)
    set({ locked: !locked })
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="More for this chat">
          <EllipsisVerticalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onSelect={onSearch}>
          <SearchIcon /> Search
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => set({ pinned: !pinned })}>
          {pinned ? <PinOffIcon /> : <PinIcon />} {pinned ? "Unpin" : "Pin to top"}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => set({ muted: !muted })}>
          {muted ? <BellIcon /> : <BellOffIcon />} {muted ? "Unmute" : "Mute"}
        </DropdownMenuItem>
        {!isDemo && (
          <DropdownMenuItem onSelect={switchLock}>
            {locked ? <LockOpenIcon /> : <LockIcon />}{" "}
            {locked ? "Take the lock off" : "Lock this chat"}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
