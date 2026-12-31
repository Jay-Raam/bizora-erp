import {
  CheckCheckIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CopyIcon,
  ReplyIcon,
  Trash2Icon,
} from "lucide-react"
import { useState } from "react"
import { cn } from "cn"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { MessageContent } from "@/shared/chat/chat.schema"
import { formatClock } from "@/shared/moments"
import type { Opened } from "./chat-device"
import { describeOpened } from "./message-text"

export type Tick = "sent" | "delivered" | "read"

const TICK_TEXT: Record<Tick, string> = {
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
}

function TickMark({ tick }: { tick: Tick }) {
  const Icon = tick === "sent" ? CheckIcon : CheckCheckIcon
  return (
    <span role="img" aria-label={TICK_TEXT[tick]} title={TICK_TEXT[tick]}>
      <Icon className={cn("size-4", tick === "read" && "text-primary")} />
    </span>
  )
}

function Shell({ isMine, children }: { isMine: boolean; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "group/bubble relative max-w-[85%] min-w-24 rounded-2xl px-3 py-2 text-sm md:max-w-[70%]",
        isMine
          ? "self-end rounded-br-sm bg-accent text-accent-foreground"
          : "self-start rounded-bl-sm bg-muted"
      )}
    >
      {children}
    </div>
  )
}

function Text({ content }: { content: MessageContent }) {
  return (
    <>
      {content.replyTo && (
        <div className="mb-1.5 rounded-lg border-l-2 border-primary bg-background/60 px-2 py-1 text-xs">
          <p className="font-medium">{content.replyTo.author}</p>
          <p className="line-clamp-2 break-words">{content.replyTo.text}</p>
        </div>
      )}
      <p className="break-words whitespace-pre-wrap">{content.text}</p>
    </>
  )
}

export function MessageBubble({
  author,
  sentAt,
  opened,
  tick,
  onReply,
  onDelete,
}: {
  author: string
  sentAt: string
  opened: Opened | undefined
  /** Only on messages of this person. */
  tick: Tick | null
  /** Left out where chats are only read. */
  onReply?: () => void
  onDelete?: () => void
}) {
  const [deleting, setDeleting] = useState(false)
  const isMine = tick !== null
  const text = opened?.state === "open" ? opened.content.text : null
  return (
    <Shell isMine={isMine}>
      <p className="sr-only">{author}:</p>
      {opened?.state === "open" ? (
        <Text content={opened.content} />
      ) : (
        <p className="italic opacity-80">{describeOpened(opened)}</p>
      )}
      <p className="mt-0.5 flex items-center justify-end gap-1 text-xs opacity-80">
        {formatClock(sentAt)}
        {tick && opened?.state !== "deleted" && <TickMark tick={tick} />}
      </p>
      {text !== null && onReply && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="secondary"
              size="icon-xs"
              aria-label={`More for the message of ${formatClock(sentAt)}`}
              className={cn(
                "absolute -top-2 opacity-0 shadow-sm group-hover/bubble:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100",
                isMine ? "-left-3" : "-right-3"
              )}
            >
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align={isMine ? "end" : "start"}>
            <DropdownMenuItem onSelect={onReply}>
              <ReplyIcon /> Reply
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                navigator.clipboard.writeText(text).then(
                  () => toast.success("Copied"),
                  () => toast.error("Could not copy")
                )
              }
            >
              <CopyIcon /> Copy
            </DropdownMenuItem>
            {isMine && (
              <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
                <Trash2Icon /> Delete for everyone
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this message for everyone?</AlertDialogTitle>
            <AlertDialogDescription>
              The text is removed and cannot be brought back. Everybody in the chat sees
              that a message was deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={onDelete}>Delete message</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Shell>
  )
}

/** On its way, or not sent. */
export function WaitingBubble({
  content,
  failed,
  onRetry,
}: {
  content: MessageContent
  failed: string | null
  onRetry: () => void
}) {
  return (
    <>
      <Shell isMine>
        <Text content={content} />
        <p className="mt-0.5 flex justify-end opacity-80">
          <span role="img" aria-label="Sending">
            <ClockIcon className="size-3.5" />
          </span>
        </p>
      </Shell>
      {failed && (
        <div role="alert" className="flex items-center gap-2 self-end text-xs">
          <span className="text-destructive">Not sent. {failed}</span>
          <Button variant="outline" size="xs" onClick={onRetry}>
            Try again
          </Button>
        </div>
      )}
    </>
  )
}
