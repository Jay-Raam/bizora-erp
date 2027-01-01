import {
  CheckCheckIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CopyIcon,
  FlagIcon,
  PencilIcon,
  PhoneIcon,
  ReplyIcon,
  Trash2Icon,
  VideoIcon,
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { REACTIONS, type MessageContent, type Reaction } from "@/shared/chat/chat.schema"
import { formatClock } from "@/shared/moments"
import type { Opened } from "./chat-device"
import { FilePart, RecordPart } from "./message-parts"
import { describeContent, describeOpened } from "./message-text"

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
      {content.file && <FilePart file={content.file} />}
      {content.call && (
        <p className="flex items-center gap-2 font-medium">
          {content.call.video ? (
            <VideoIcon className="size-4" />
          ) : (
            <PhoneIcon className="size-4" />
          )}
          {describeContent(content)}
        </p>
      )}
      {content.record && <RecordPart record={content.record} />}
      {content.text && <p className="break-words whitespace-pre-wrap">{content.text}</p>}
    </>
  )
}

const REACTION_NAMES: Record<Reaction, string> = {
  "👍": "Thumbs up",
  "❤️": "Heart",
  "😂": "Laughing",
  "😮": "Surprised",
  "🙏": "Thank you",
  "✅": "Done",
}

type Actions = {
  onReact: (emoji: Reaction) => void
  /** Not where this person may only read. */
  onReply?: () => void
  /** Only for a while after sending. */
  onEdit?: () => void
  onDelete: () => void
  /** Only of what others wrote. */
  onReport?: () => void
}
type Shown = { emoji: Reaction; name: string; isMine: boolean }

export function MessageBubble({
  author,
  showsAuthor = false,
  sentAt,
  isEdited = false,
  opened,
  tick,
  reactions = [],
  actions,
}: {
  author: string
  /** In a group, above the first of several messages of one person. */
  showsAuthor?: boolean
  sentAt: string
  isEdited?: boolean
  opened: Opened | undefined
  /** Only on messages of this person. */
  tick: Tick | null
  reactions?: Shown[]
  /** Left out where chats are only read. */
  actions?: Actions
}) {
  const [deleting, setDeleting] = useState(false)
  const isMine = tick !== null
  const text = opened?.state === "open" ? opened.content.text : null
  return (
    <Shell isMine={isMine}>
      <p
        className={cn(
          "mb-0.5 text-xs font-medium text-primary",
          !showsAuthor && "sr-only"
        )}
      >
        {author}
        {!showsAuthor && ":"}
      </p>
      {opened?.state === "open" ? (
        <Text content={opened.content} />
      ) : (
        <p className="italic opacity-80">{describeOpened(opened)}</p>
      )}
      <p className="mt-0.5 flex items-center justify-end gap-1 text-xs opacity-80">
        {isEdited && opened?.state !== "deleted" && "Changed"} {formatClock(sentAt)}
        {tick && opened?.state !== "deleted" && <TickMark tick={tick} />}
      </p>
      {text !== null && actions && (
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
            <div className="flex">
              {REACTIONS.map((emoji) => (
                <DropdownMenuItem
                  key={emoji}
                  aria-label={REACTION_NAMES[emoji]}
                  className="justify-center px-2 text-lg"
                  onSelect={() => actions.onReact(emoji)}
                >
                  {emoji}
                </DropdownMenuItem>
              ))}
            </div>
            <DropdownMenuSeparator />
            {actions.onReply && (
              <DropdownMenuItem onSelect={actions.onReply}>
                <ReplyIcon /> Reply
              </DropdownMenuItem>
            )}
            {text !== "" && (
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
            )}
            {actions.onEdit && (
              <DropdownMenuItem onSelect={actions.onEdit}>
                <PencilIcon /> Change
              </DropdownMenuItem>
            )}
            {actions.onReport && (
              <DropdownMenuItem onSelect={actions.onReport}>
                <FlagIcon /> Report message
              </DropdownMenuItem>
            )}
            {isMine && (
              <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
                <Trash2Icon /> Delete for everyone
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {opened?.state === "open" && reactions.length > 0 && (
        <Reactions reactions={reactions} onReact={actions?.onReact} />
      )}
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this message for everyone?</AlertDialogTitle>
            <AlertDialogDescription>
              It is removed and cannot be brought back, also its file. Everybody in the
              chat sees that a message was deleted.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={actions?.onDelete}>
              Delete message
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Shell>
  )
}

/** One small button for each sign. Pressing it adds one's own, or takes it away. */
function Reactions({
  reactions,
  onReact,
}: {
  reactions: Shown[]
  onReact?: (emoji: Reaction) => void
}) {
  const signs = REACTIONS.filter((emoji) => reactions.some((one) => one.emoji === emoji))
  return (
    <div className="mt-1.5 flex flex-wrap gap-1">
      {signs.map((emoji) => {
        const same = reactions.filter((one) => one.emoji === emoji)
        const names = same.map((one) => one.name).join(", ")
        const isMine = same.some((one) => one.isMine)
        return (
          <Button
            key={emoji}
            variant="outline"
            size="xs"
            className={cn("rounded-full bg-background", isMine && "border-primary")}
            aria-pressed={isMine}
            aria-label={`${REACTION_NAMES[emoji]}: ${names}`}
            title={names}
            onClick={() => onReact?.(emoji)}
          >
            {emoji} {same.length > 1 && same.length}
          </Button>
        )
      })}
    </div>
  )
}

/** On its way, or not sent. */
export function WaitingBubble({
  words,
  failed,
  onRetry,
}: {
  words: string
  failed: string | null
  onRetry: () => void
}) {
  return (
    <>
      <Shell isMine>
        <p className="break-words whitespace-pre-wrap">{words}</p>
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
