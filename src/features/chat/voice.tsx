import { useCallback, useEffect, useRef, useState } from "react"
import { PauseIcon, PlayIcon, SendHorizontalIcon, Trash2Icon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { messageOf } from "@/lib/api"
import { LONGEST_VOICE_SECONDS, type SentFile } from "@/shared/chat/files"
import { useChatFile, type Recording } from "./chat-files"

/** "1:05" */
const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`

/** Every phone and browser plays the first. The others are for browsers that cannot record it. */
const FORMATS = [
  { mime: "audio/mp4;codecs=mp4a.40.2", type: "m4a" },
  { mime: "audio/mp4", type: "m4a" },
  { mime: "audio/webm;codecs=opus", type: "webm" },
] as const

/** Records from the moment it is shown, until it is sent or thrown away. */
export function VoiceRecorder({
  onSend,
  onCancel,
  onProblem,
}: {
  onSend: (recording: Recording) => void
  onCancel: () => void
  onProblem: (words: string) => void
}) {
  const [seconds, setSeconds] = useState(0)
  const [isReady, setIsReady] = useState(false)
  const recorder = useRef<MediaRecorder | null>(null)
  const isWanted = useRef(false)

  useEffect(() => {
    let isGone = false
    let stream: MediaStream | undefined
    let timer: ReturnType<typeof setInterval> | undefined
    const begin = async () => {
      const format = FORMATS.find(({ mime }) => MediaRecorder.isTypeSupported(mime))
      if (!format) return onProblem("This browser cannot record sound.")
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      } catch {
        return onProblem(
          "Allow the microphone for Bizora in your browser, then try again."
        )
      }
      if (isGone) return stream.getTracks().forEach((track) => track.stop())
      const machine = new MediaRecorder(stream, {
        mimeType: format.mime,
        audioBitsPerSecond: 32_000,
      })
      const pieces: Blob[] = []
      const startedAt = performance.now()
      const length = () => (performance.now() - startedAt) / 1000
      machine.ondataavailable = ({ data }) => pieces.push(data)
      machine.onstop = () => {
        if (isWanted.current)
          onSend({
            sound: new Blob(pieces),
            type: format.type,
            seconds: Math.min(Math.round(length() * 10) / 10, LONGEST_VOICE_SECONDS),
          })
      }
      machine.start()
      recorder.current = machine
      setIsReady(true)
      timer = setInterval(() => {
        setSeconds(length())
        // The longest one is sent as it is, rather than lost.
        if (length() >= LONGEST_VOICE_SECONDS && machine.state === "recording") {
          isWanted.current = true
          machine.stop()
        }
      }, 250)
    }
    void begin()
    return () => {
      isGone = true
      clearInterval(timer)
      if (recorder.current?.state === "recording") recorder.current.stop()
      stream?.getTracks().forEach((track) => track.stop())
    }
    // Once for each recording. The functions are new with every drawing of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="flex items-center gap-2">
      <Button
        type="button"
        variant="ghost"
        size="icon-lg"
        aria-label="Throw the recording away"
        onClick={onCancel}
      >
        <Trash2Icon />
      </Button>
      <p role="status" className="flex flex-1 items-center gap-2 text-sm tabular-nums">
        <span className="size-2.5 rounded-full bg-destructive motion-safe:animate-pulse" />
        {isReady ? `Recording ${clock(seconds)}` : "Waiting for the microphone"}
      </p>
      <Button
        type="button"
        size="icon-lg"
        aria-label="Send voice note"
        disabled={!isReady}
        onClick={() => {
          isWanted.current = true
          recorder.current?.stop()
        }}
      >
        <SendHorizontalIcon />
      </Button>
    </div>
  )
}

export function VoicePlayer({ file }: { file: SentFile }) {
  const [wanted, setWanted] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [at, setAt] = useState(0)
  const player = useRef<HTMLAudioElement | null>(null)
  const sound = useChatFile(file, wanted)
  const length = file.seconds ?? 0
  const connect = useCallback(
    (element: HTMLAudioElement) => {
      const address = URL.createObjectURL(sound.data!)
      player.current = element
      element.src = address
      element.play().catch(() => {})
      return () => {
        element.pause()
        player.current = null
        URL.revokeObjectURL(address)
      }
    },
    [sound.data]
  )
  const press = () => {
    if (!wanted) return setWanted(true)
    if (sound.isError) return void sound.refetch()
    if (isPlaying) player.current?.pause()
    else void player.current?.play()
  }
  return (
    <div className="min-w-52">
      <div className="flex items-center gap-3">
        <Button
          size="icon"
          className="rounded-full"
          aria-label={isPlaying ? "Pause voice note" : "Play voice note"}
          onClick={press}
        >
          {sound.isFetching ? <Spinner /> : isPlaying ? <PauseIcon /> : <PlayIcon />}
        </Button>
        <Progress
          aria-label="How far it has played"
          className="flex-1 bg-foreground/20"
          value={length > 0 ? Math.min(100, (at / length) * 100) : 0}
        />
        <span className="text-xs tabular-nums">{clock(at > 0 ? at : length)}</span>
      </div>
      {sound.isError && (
        <p className="mt-1 text-xs text-destructive">{messageOf(sound.error)}</p>
      )}
      {sound.data && (
        <audio
          ref={connect}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onTimeUpdate={(event) => setAt(event.currentTarget.currentTime)}
          onEnded={() => {
            setIsPlaying(false)
            setAt(0)
          }}
        />
      )}
    </div>
  )
}
