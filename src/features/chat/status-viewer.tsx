import { useEffect, useState } from "react"
import Link from "next/link"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import {
  ArrowLeftIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  SendHorizontalIcon,
} from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { LoadError } from "@/components/common/load-error"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ChatDocument,
  DeleteChatMessageDocument,
  MarkChatReadDocument,
  StartChatDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatClock } from "@/shared/moments"
import { useChatLine } from "@/stores/chat-line"
import { PersonAvatar } from "./chat-avatar"
import { sendContent, type Chat, type Home, type Me, type Opened } from "./chat-device"
import { FilePart } from "./message-parts"
import { describeOpened } from "./message-text"
import { useNewsEvery, useOpened } from "./use-chat"

type Props = { home: Home; me: Me; adminKey: NonNullable<Home["adminKey"]> }

export function StatusViewer({ chatId, ...rest }: Props & { chatId: string }) {
  const { at } = useWorkspace().settings
  const query = useApi(
    ChatDocument,
    { at, id: chatId },
    { refetchInterval: useNewsEvery() }
  )
  if (query.isPending) return <Skeleton className="m-4 h-80" />
  if (!query.data)
    return (
      <div className="p-4">
        <LoadError error={query.error} onRetry={() => query.refetch()} />
      </div>
    )
  return <Posts chatId={chatId} chat={query.data.chat} {...rest} />
}

/** One after the other, at the pace of the reader. */
function Posts({
  chatId,
  chat,
  home,
  me,
  adminKey,
}: Props & { chatId: string; chat: Chat }) {
  const { basePath, settings, user } = useWorkspace()
  const { at } = settings
  const queries = useQueryClient()
  const tell = useChatLine((line) => line.tell)
  const [chosen, setChosen] = useState<string | null>(null)
  const remove = useChange(DeleteChatMessageDocument, "Taken off your status")
  const posts = chat.messages
    .filter((message) => message.sealed !== null && message.note === null)
    .toReversed()
  const opened = useOpened(chatId, posts, chat.keys, me)
  const myId = home.me?.id ?? ""
  const myMark = chat.members.find((member) => member.userId === myId)?.readTo ?? null
  // Where the person stopped the last time, as it was when this was opened.
  const [startedAt] = useState(myMark)
  const firstNew = posts.findIndex((post) => startedAt === null || post.id > startedAt)
  const index = Math.max(
    0,
    chosen === null ? firstNew : posts.findIndex((post) => post.id === chosen)
  )
  const post = posts.at(index)
  const isMine = home.statuses.some(
    (status) => status.chatId === chatId && status.personId === home.me?.id
  )
  const personId = post?.senderId

  const seen = post && !isMine && (myMark === null || post.id > myMark) ? post.id : null
  useEffect(() => {
    if (!seen || !personId || document.visibilityState !== "visible") return
    callApi(MarkChatReadDocument, { at, id: chatId, to: seen })
      .then(() => {
        tell({ type: "progress", chat: chatId, to: [personId] })
        return Promise.all([
          queries.invalidateQueries({ queryKey: ["ChatHome"] }),
          queries.invalidateQueries({ queryKey: ["Chat"] }),
        ])
      })
      .catch(() => {})
    // Once for each post.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seen])

  const back = (
    <Button variant="ghost" size="icon" asChild className="-ml-1 md:hidden">
      <Link href={`${basePath}/chat?tab=status`} aria-label="Back to all statuses">
        <ArrowLeftIcon />
      </Link>
    </Button>
  )
  if (!post)
    return (
      <div className="flex h-full flex-col p-3">
        {back}
        <p className="m-auto text-sm text-muted-foreground">Nothing here any more.</p>
      </div>
    )
  const person = isMine ? home.me : home.people.find((one) => one.id === post.senderId)
  const name = isMine ? user.name : (person?.name ?? "Someone who left")
  const viewers = chat.members.flatMap(({ userId, readTo }) => {
    const viewer = home.people.find((one) => one.id === userId)
    return viewer && readTo !== null && readTo >= post.id ? [viewer.name] : []
  })
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 items-center gap-3 border-b px-3 py-2.5 md:px-4">
        {back}
        <PersonAvatar person={person} name={name} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-medium">{isMine ? "My status" : name}</h2>
          <p className="text-xs text-muted-foreground">
            {formatClock(post.sentAt)}, {index + 1} of {posts.length}
          </p>
        </div>
        {isMine && (
          <ConfirmButton
            label="Take off"
            title="Take this off your status?"
            description="It is erased, and nobody can see it any more."
            confirmLabel="Take it off"
            disabled={remove.isPending}
            onConfirm={() => remove.mutate({ at, id: post.id })}
          />
        )}
      </header>
      <div aria-hidden className="flex gap-1 px-3 pt-2 md:px-4">
        {posts.map((one, place) => (
          <span
            key={one.id}
            className={cn(
              "h-1 flex-1 rounded-full",
              place <= index ? "bg-primary" : "bg-border"
            )}
          />
        ))}
      </div>
      <div
        className="flex min-h-0 flex-1 items-center gap-1 px-1 py-3 md:px-3"
        aria-live="polite"
      >
        <Button
          variant="ghost"
          size="icon"
          aria-label="Before"
          disabled={index === 0}
          onClick={() => setChosen(posts[index - 1].id)}
        >
          <ChevronLeftIcon />
        </Button>
        <Post opened={opened[post.id]} />
        <Button
          variant="ghost"
          size="icon"
          aria-label="Next"
          disabled={index === posts.length - 1}
          onClick={() => setChosen(posts[index + 1].id)}
        >
          <ChevronRightIcon />
        </Button>
      </div>
      {isMine ? (
        <p className="border-t p-4 text-center text-sm text-muted-foreground">
          {viewers.length === 0
            ? "Nobody has seen it yet."
            : `Seen by ${viewers.join(", ")}`}
        </p>
      ) : (
        person?.ready &&
        home.stoppedUntil === null && (
          <Reply
            key={post.id}
            name={person.name}
            onSend={async (text) => {
              const { startChat } = await callApi(StartChatDocument, {
                at,
                personId: person.id,
              })
              const about = describeOpened(opened[post.id]).slice(0, 180)
              await sendContent(
                { at, chatId: startChat, adminKey, me },
                crypto.randomUUID(),
                { text, replyTo: { author: `${name}, status`, text: about } }
              )
              tell({ type: "news", chat: startChat, to: [person.id] })
              await queries.invalidateQueries({ queryKey: ["ChatHome"] })
            }}
          />
        )
      )}
    </div>
  )
}

function Post({ opened }: { opened: Opened | undefined }) {
  if (opened?.state !== "open")
    return (
      <p className="flex-1 text-center text-sm text-muted-foreground">
        {describeOpened(opened)}
      </p>
    )
  const { text, file } = opened.content
  return (
    <div className="flex max-h-full min-w-0 flex-1 flex-col items-center gap-3 overflow-y-auto rounded-xl bg-accent p-6 text-center text-accent-foreground">
      {file && <FilePart file={file} />}
      {text && (
        <p
          className={cn(
            "my-auto break-words whitespace-pre-wrap",
            file || text.length > 160 ? "text-base" : "text-2xl font-medium text-balance"
          )}
        >
          {text}
        </p>
      )}
    </div>
  )
}

/** Goes as a message to that person alone, not into the status. */
function Reply({
  name,
  onSend,
}: {
  name: string
  onSend: (text: string) => Promise<void>
}) {
  const [text, setText] = useState("")
  const send = useMutation({
    mutationFn: () => onSend(text.trim()),
    onSuccess: () => {
      setText("")
      toast.success(`Sent to ${name}`)
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  return (
    <form
      className="flex shrink-0 gap-2 border-t p-2 md:p-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (text.trim() !== "") send.mutate()
      }}
    >
      <Input
        aria-label={`Reply to ${name}`}
        placeholder={`Reply to ${name}`}
        maxLength={1000}
        className="h-9"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <Button
        type="submit"
        size="icon-lg"
        aria-label="Send reply"
        disabled={text.trim() === "" || send.isPending}
      >
        <SendHorizontalIcon />
      </Button>
    </form>
  )
}
