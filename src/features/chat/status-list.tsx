import { useRef, useState } from "react"
import Link from "next/link"
import { useMutation } from "@tanstack/react-query"
import { ImageIcon, PlusIcon, XIcon } from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { StartStatusDocument } from "@/graphql/generated/graphql"
import { ApiError, callApi, messageOf } from "@/lib/api"
import { useRefresh } from "@/lib/use-change"
import { LONGEST_STATUS } from "@/shared/chat/chat.schema"
import { formatClock } from "@/shared/moments"
import { useChatLine } from "@/stores/chat-line"
import { AvailabilityMenu } from "./availability"
import { PersonAvatar } from "./chat-avatar"
import { sendContent, type Home, type Me } from "./chat-device"
import { sendPhoto, whyNot } from "./chat-files"
import { needClean } from "./word-filter"

type Props = { home: Home; me: Me; adminKey: NonNullable<Home["adminKey"]> }

/** What people show of the last day. A ring marks what this person has not seen yet. */
export function StatusList({
  home,
  me,
  adminKey,
  chosen,
}: Props & { chosen: string | null }) {
  const { basePath } = useWorkspace()
  const [writing, setWriting] = useState(false)
  const mine = home.statuses.find((status) => status.personId === home.me?.id)
  const others = home.statuses.flatMap((status) => {
    const person = home.people.find((one) => one.id === status.personId)
    return person ? [{ ...status, person }] : []
  })
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      {home.me && <AvailabilityMenu me={home.me} />}
      <div className="mt-3 flex items-center gap-3 rounded-lg px-2 py-2">
        <PersonAvatar person={home.me} />
        <div className="min-w-0 flex-1 text-sm">
          <p className="font-medium">My status</p>
          {mine ? (
            <Link
              href={`${basePath}/chat?status=${mine.chatId}`}
              className="text-primary underline-offset-4 hover:underline"
            >
              {mine.posts === 1 ? "See it" : `See all ${mine.posts}`}
            </Link>
          ) : (
            <p className="text-muted-foreground">Everybody sees it for 24 hours</p>
          )}
        </div>
        <Button
          size="icon"
          variant="outline"
          aria-label="Add to my status"
          onClick={() => setWriting(true)}
        >
          <PlusIcon />
        </Button>
      </div>
      <h2 className="px-2 pt-4 pb-1 text-xs font-medium text-muted-foreground">
        The team today
      </h2>
      {others.length === 0 && (
        <p className="px-2 py-3 text-sm text-muted-foreground">
          Nobody shows anything right now.
        </p>
      )}
      <ul>
        {others.map(({ chatId, person, posts, unseen, lastAt }) => (
          <li key={chatId}>
            <Link
              href={`${basePath}/chat?status=${chatId}`}
              aria-current={chatId === chosen ? "page" : undefined}
              className={cn(
                "flex items-center gap-3 rounded-lg px-2 py-2.5 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                chatId === chosen && "bg-muted"
              )}
            >
              <span
                className={cn(
                  "rounded-full border-2 p-0.5",
                  unseen > 0 ? "border-primary" : "border-border"
                )}
              >
                <PersonAvatar person={person} className="size-9" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{person.name}</span>
                <span className="block text-muted-foreground">
                  {formatClock(lastAt)}, {unseen > 0 ? `${unseen} new` : `${posts} seen`}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <Dialog open={writing} onOpenChange={setWriting}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add to my status</DialogTitle>
            <DialogDescription>
              Your whole team sees it for 24 hours. Then it is erased.
            </DialogDescription>
          </DialogHeader>
          <StatusForm
            home={home}
            me={me}
            adminKey={adminKey}
            onDone={() => setWriting(false)}
          />
        </DialogContent>
      </Dialog>
    </div>
  )
}

function StatusForm({ home, me, adminKey, onDone }: Props & { onDone: () => void }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const tell = useChatLine((line) => line.tell)
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState("")
  const [photo, setPhoto] = useState<File | null>(null)
  const post = useMutation({
    mutationFn: async () => {
      if (text.trim() === "" && !photo)
        throw new ApiError("Write something or choose a photo.", "INVALID")
      // Before the photo is sent for nothing.
      needClean({ text })
      const { startStatus } = await callApi(StartStatusDocument, { at })
      const file = photo ? await sendPhoto(at, startStatus, photo) : undefined
      await sendContent({ at, chatId: startStatus, adminKey, me }, crypto.randomUUID(), {
        text: text.trim(),
        ...(file && { file }),
      })
      return startStatus
    },
    onSuccess: async (chatId) => {
      tell({ type: "news", chat: chatId, to: home.people.map((person) => person.id) })
      toast.success("Added to your status")
      onDone()
      await refresh()
    },
  })
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        post.mutate()
      }}
    >
      <Field data-invalid={post.isError}>
        <FieldLabel htmlFor="status-text">What are you up to?</FieldLabel>
        <Textarea
          id="status-text"
          rows={4}
          maxLength={LONGEST_STATUS}
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            post.reset()
          }}
        />
        {post.isError && <FieldError>{messageOf(post.error)}</FieldError>}
      </Field>
      {home.maySendFiles && (
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <Input
            ref={input}
            type="file"
            accept="image/*"
            aria-label="Photo for my status"
            className="hidden"
            onChange={(event) => {
              const [file] = event.target.files ?? []
              event.target.value = ""
              if (!file) return
              const problem = whyNot(file, true)
              if (problem) toast.error(problem)
              else setPhoto(file)
            }}
          />
          <Button type="button" variant="outline" onClick={() => input.current?.click()}>
            <ImageIcon /> {photo ? "Another photo" : "Add a photo"}
          </Button>
          {photo && (
            <>
              <span className="truncate">{photo.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Take the photo off"
                onClick={() => setPhoto(null)}
              >
                <XIcon />
              </Button>
            </>
          )}
        </div>
      )}
      <DialogFooter>
        <SubmitButton size="default" pending={post.isPending}>
          Show it to the team
        </SubmitButton>
      </DialogFooter>
    </form>
  )
}
