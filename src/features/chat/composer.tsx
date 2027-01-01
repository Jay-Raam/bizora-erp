import { useState } from "react"
import { toast } from "sonner"
import { CheckIcon, MicIcon, SendHorizontalIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { LONGEST_MESSAGE } from "@/shared/chat/chat.schema"
import { AttachedList, AttachMenu, takeFiles, type Attached } from "./attachments"
import type { Recording } from "./chat-files"
import { VoiceRecorder } from "./voice"
import { whyNotClean } from "./word-filter"

/** Where a message is written. With `startWith` it changes one that was sent already. */
export function Composer({
  to,
  startWith,
  about,
  maySendFiles,
  onCancel,
  onTyping,
  onSend,
  onVoice,
}: {
  to: string
  startWith?: string
  /** The message that this is about: a reply to it, or a change of it. */
  about?: { title: string; text: string }
  onCancel: () => void
  onTyping: () => void
  onSend: (text: string, attached: Attached[]) => void
  onVoice: (recording: Recording) => void
  maySendFiles: boolean
}) {
  const [text, setText] = useState(startWith ?? "")
  const [toldAt, setToldAt] = useState(-3_000)
  const [attached, setAttached] = useState<Attached[]>([])
  const [isRecording, setIsRecording] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const isChange = startWith !== undefined
  const isEmpty = text.trim() === "" && attached.length === 0
  const attach = (more: Attached[]) => setAttached((all) => [...all, ...more])
  const submit = () => {
    if (isEmpty) return
    // Here as well as before sending, so that the text stays and can be changed.
    const why = whyNotClean(text)
    setProblem(why)
    if (why) return
    onSend(text.trim(), attached)
    setAttached([])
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
      {problem && (
        <p role="alert" className="mb-2 px-1 text-sm text-destructive">
          {problem}
        </p>
      )}
      <AttachedList
        attached={attached}
        onRemove={(id) => setAttached((all) => all.filter((one) => one.id !== id))}
      />
      {isRecording ? (
        <VoiceRecorder
          onSend={(recording) => {
            setIsRecording(false)
            onVoice(recording)
          }}
          onCancel={() => setIsRecording(false)}
          onProblem={(words) => {
            setIsRecording(false)
            toast.error(words)
          }}
        />
      ) : (
        <div className="flex items-end gap-2">
          {!isChange && <AttachMenu maySendFiles={maySendFiles} onAttach={attach} />}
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
              setProblem(null)
              // The other side shows it for five seconds.
              if (event.target.value === "" || event.timeStamp - toldAt < 3_000) return
              setToldAt(event.timeStamp)
              onTyping()
            }}
            onPaste={(event) => {
              const pictures = [...event.clipboardData.files].filter((file) =>
                file.type.startsWith("image/")
              )
              if (!maySendFiles || isChange || pictures.length === 0) return
              event.preventDefault()
              attach(takeFiles(pictures, true))
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && about) return onCancel()
              // Shift and Enter starts a new line. While a word is being composed, Enter ends it.
              if (
                event.key !== "Enter" ||
                event.shiftKey ||
                event.nativeEvent.isComposing
              )
                return
              event.preventDefault()
              submit()
            }}
          />
          {isEmpty && !isChange && maySendFiles ? (
            <Button
              type="button"
              size="icon-lg"
              aria-label="Record a voice note"
              onClick={() => setIsRecording(true)}
            >
              <MicIcon />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon-lg"
              aria-label={isChange ? "Save change" : "Send"}
              disabled={isChange ? text.trim() === "" : isEmpty}
            >
              {isChange ? <CheckIcon /> : <SendHorizontalIcon />}
            </Button>
          )}
        </div>
      )}
    </form>
  )
}
