"use client"

import { useCallback, useEffect, useState } from "react"
import {
  Maximize2Icon,
  MicIcon,
  MicOffIcon,
  Minimize2Icon,
  MonitorUpIcon,
  PhoneIcon,
  PhoneOffIcon,
  VideoIcon,
  VideoOffIcon,
} from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { useCall } from "@/stores/call"
import { PersonAvatar } from "../chat-avatar"
import { useCaller } from "../use-chat"
import {
  acceptCall,
  canShareScreen,
  declineCall,
  hangUp,
  toggleCamera,
  toggleMuted,
  toggleScreen,
} from "./engine"

/** The call of this window, on every page of the app. */
export function CallWindow() {
  const phase = useCall((state) => state.phase)
  // Leaving the company ends the call, because nothing would be left to hang up with.
  useEffect(() => () => hangUp(), [])
  if (phase === "none") return null
  return phase === "ringing" ? <Ringing /> : <Talking />
}

const say = async (work: Promise<string | null>) => {
  const problem = await work
  if (problem) toast.error(problem)
}

function Ringing() {
  const call = useCall((state) => state.call)!
  const person = useCaller(call.personId)
  return (
    <Dialog open>
      <DialogContent
        showCloseButton={false}
        className="text-center sm:max-w-xs"
        // Closing it by accident would be rude.
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <PersonAvatar
          person={person}
          name={call.name}
          className="mx-auto size-24 text-2xl"
        />
        <DialogTitle className="text-xl">{call.name}</DialogTitle>
        <DialogDescription>
          {call.video ? "Incoming video call" : "Incoming voice call"}
        </DialogDescription>
        <div className="mt-2 flex justify-center gap-6">
          <RoundButton label="Decline" danger onClick={declineCall}>
            <PhoneOffIcon />
          </RoundButton>
          <RoundButton
            label={call.video ? "Answer with sound" : "Answer"}
            onClick={() => say(acceptCall(false))}
          >
            <PhoneIcon />
          </RoundButton>
          {call.video && (
            <RoundButton label="Answer with camera" onClick={() => say(acceptCall(true))}>
              <VideoIcon />
            </RoundButton>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function RoundButton({
  label,
  danger,
  children,
  ...button
}: { label: string; danger?: boolean } & React.ComponentProps<typeof Button>) {
  return (
    <Button
      size="icon"
      variant={danger ? "destructive" : "default"}
      className="size-14 rounded-full [&_svg]:size-6"
      aria-label={label}
      title={label}
      {...button}
    >
      {children}
    </Button>
  )
}

function Talking() {
  const { phase, call, reason, isWeak, muted, shows, theirs, mine, remote } = useCall()
  const person = useCaller(call!.personId)
  const [small, setSmall] = useState(false)
  const { name } = call!
  const seesThem = phase === "talking" && theirs.shows !== "nothing"
  const seesMe = shows !== "nothing"
  // Without pictures it stays out of the way, so that work can go on.
  const isLarge = (seesThem || seesMe) && !small
  const isOver = phase === "over"
  return (
    <section
      aria-label={`Call with ${name}`}
      className={cn(
        "fixed z-40 flex flex-col overflow-hidden border bg-card shadow-xl print:hidden",
        isLarge
          ? "inset-2 rounded-xl md:inset-6"
          : "right-3 bottom-3 w-80 max-w-[calc(100vw-1.5rem)] rounded-xl"
      )}
    >
      <header className="flex items-center gap-3 px-3 py-2.5">
        <PersonAvatar person={person} name={name} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-medium">{name}</h2>
          <p className="truncate text-xs text-muted-foreground" aria-live="polite">
            {isOver ? (
              reason
            ) : phase === "calling" ? (
              "Calling"
            ) : phase === "connecting" ? (
              "Connecting"
            ) : isWeak ? (
              "Weak connection, trying again"
            ) : (
              <Clock />
            )}
            {!isOver && phase === "talking" && theirs.muted && ", microphone off"}
          </p>
        </div>
        {(seesThem || seesMe) && !isOver && (
          <Button
            variant="ghost"
            size="icon"
            aria-label={small ? "Make the call large" : "Make the call small"}
            onClick={() => setSmall(!small)}
          >
            {small ? <Maximize2Icon /> : <Minimize2Icon />}
          </Button>
        )}
      </header>
      {remote && !isOver && <Sound stream={remote} />}
      {(seesThem || seesMe) && !isOver && (
        <div
          className={cn(
            "relative min-h-0 bg-black",
            isLarge ? "flex-1" : "aspect-video w-full"
          )}
        >
          {seesThem && remote ? (
            <Picture
              stream={remote}
              label={theirs.shows === "screen" ? `Screen of ${name}` : `Video of ${name}`}
              className="size-full object-contain"
            />
          ) : (
            <p className="flex size-full items-center justify-center text-sm text-white">
              {name} shows no picture
            </p>
          )}
          {seesMe && mine && (
            <Picture
              stream={mine}
              label={shows === "screen" ? "My screen" : "My video"}
              className={cn(
                "absolute right-3 bottom-3 aspect-video rounded-lg border border-white/30 bg-black object-cover",
                isLarge ? "w-32 md:w-48" : "w-20",
                // As in a mirror, which is how people know themselves.
                shows === "camera" && "-scale-x-100"
              )}
            />
          )}
        </div>
      )}
      {!isOver && (
        <footer className="flex items-center justify-center gap-2 p-3">
          <Button
            size="icon-lg"
            variant={muted ? "secondary" : "outline"}
            className="rounded-full"
            aria-label={muted ? "Turn my microphone on" : "Turn my microphone off"}
            onClick={toggleMuted}
          >
            {muted ? <MicOffIcon /> : <MicIcon />}
          </Button>
          <Button
            size="icon-lg"
            variant={shows === "camera" ? "secondary" : "outline"}
            className="rounded-full"
            disabled={phase !== "talking"}
            aria-label={shows === "camera" ? "Turn my camera off" : "Turn my camera on"}
            onClick={() => say(toggleCamera())}
          >
            {shows === "camera" ? <VideoIcon /> : <VideoOffIcon />}
          </Button>
          {canShareScreen() && (
            <Button
              size="icon-lg"
              variant={shows === "screen" ? "secondary" : "outline"}
              className="rounded-full"
              disabled={phase !== "talking"}
              aria-label={
                shows === "screen" ? "Stop showing my screen" : "Show my screen"
              }
              onClick={() => say(toggleScreen())}
            >
              <MonitorUpIcon />
            </Button>
          )}
          <Button
            size="icon-lg"
            variant="destructive"
            className="rounded-full"
            aria-label="Hang up"
            onClick={hangUp}
          >
            <PhoneOffIcon />
          </Button>
        </footer>
      )}
      {isLarge && !isOver && (
        <p className="pb-2 text-center text-xs text-muted-foreground">
          End-to-end encrypted, from device to device. Nobody records it.
        </p>
      )}
    </section>
  )
}

/** "3:20", counting up. */
function Clock() {
  const startedAt = useCall((state) => state.startedAt)
  const [now, setNow] = useState(startedAt)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const seconds = Math.max(0, Math.round((now - startedAt) / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}

function useStream<Element extends HTMLMediaElement>(stream: MediaStream) {
  return useCallback(
    (element: Element) => {
      element.srcObject = stream
      element.play().catch(() => {})
      return () => {
        element.srcObject = null
      }
    },
    [stream]
  )
}

/** Of its own, so that it goes on when the picture is not shown. */
function Sound({ stream }: { stream: MediaStream }) {
  return <audio ref={useStream<HTMLAudioElement>(stream)} />
}

function Picture({
  stream,
  label,
  className,
}: {
  stream: MediaStream
  label: string
  className?: string
}) {
  return (
    <video
      ref={useStream<HTMLVideoElement>(stream)}
      aria-label={label}
      muted
      playsInline
      className={className}
    />
  )
}
