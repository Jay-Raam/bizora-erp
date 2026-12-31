import { useState } from "react"
import { CheckIcon, SendHorizontalIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { LONGEST_MESSAGE } from "@/shared/chat/chat.schema"

/** Where a message is written. With `startWith` it changes one that was sent already. */
export function Composer({
  to,
  startWith,
  about,
  onCancel,
  onTyping,
  onSend,
}: {
  to: string
  startWith?: string
  /** The message that this is about: a reply to it, or a change of it. */
  about?: { title: string; text: string }
  onCancel: () => void
  onTyping: () => void
  onSend: (text: string) => void
}) {
  const [text, setText] = useState(startWith ?? "")
  const [toldAt, setToldAt] = useState(-3_000)
  const isChange = startWith !== undefined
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
      {about && (
        <div className="mb-2 flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
          <div className="min-w-0 flex-1">
            <p className="font-medium">{about.title}</p>
            <p className="truncate text-muted-foreground">{about.text}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={isChange ? "Do not change it" : "Do not reply to it"}
            onClick={onCancel}
          >
            <XIcon />
          </Button>
        </div>
      )}
      <div className="flex items-end gap-2">
        <Textarea
          aria-label={isChange ? "Changed message" : `Message to ${to}`}
          placeholder="Write a message"
          rows={1}
          autoFocus={isChange}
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
            if (event.key === "Escape" && about) return onCancel()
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
          aria-label={isChange ? "Save change" : "Send"}
          disabled={text.trim() === ""}
        >
          {isChange ? <CheckIcon /> : <SendHorizontalIcon />}
        </Button>
      </div>
    </form>
  )
}
