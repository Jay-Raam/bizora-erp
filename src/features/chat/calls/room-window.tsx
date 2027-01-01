"use client"

import { useCallback, useEffect, useState } from "react"
import type { Track } from "livekit-client"
import {
  Maximize2Icon,
  MicIcon,
  MicOffIcon,
  Minimize2Icon,
  MonitorUpIcon,
  PhoneOffIcon,
  VideoIcon,
  VideoOffIcon,
} from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { useRoom, type InRoom } from "@/stores/room"
import { GroupAvatar, PersonAvatar } from "../chat-avatar"
import { useCaller } from "../use-chat"
import { CallClock } from "./call-clock"
import { canShareScreen } from "./engine"
import { leaveRoom, switchMine } from "./rooms"

/** The group call of this window, on every page of the app. */
export function RoomWindow() {
  const { phase, call, people, reason, isWeak, startedAt } = useRoom()
  const [small, setSmall] = useState(false)
  useEffect(() => () => leaveRoom(), [])
  if (phase === "none" || !call) return null
  const screens = people.filter((one) => one.screen !== null)
  const isOver = phase === "over"
  const isLarge = phase === "in" && !small
  const say = async (work: Promise<string | null>) => {
    const problem = await work
    if (problem) toast.error(problem)
  }
  const me = people.find((one) => one.isMe)
  const [hasMicrophone, hasCamera, hasScreen] = [
    me !== undefined && !me.isMuted,
    !!me?.camera,
    !!me?.screen,
  ]
  return (
    <section
      aria-label={`Group call ${call.name}`}
      className={cn(
        "fixed z-40 flex flex-col overflow-hidden border bg-card shadow-xl print:hidden",
        isLarge
          ? "inset-2 rounded-xl md:inset-6"
          : "right-3 bottom-3 w-80 max-w-[calc(100vw-1.5rem)] rounded-xl"
      )}
    >
      <header className="flex items-center gap-3 px-3 py-2.5">
        <GroupAvatar />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-medium">{call.name}</h2>
          <p className="truncate text-xs text-muted-foreground" aria-live="polite">
            {isOver ? (
              reason
            ) : phase === "joining" ? (
              "Joining"
            ) : isWeak ? (
              "Weak connection, trying again"
            ) : (
              <>
                <CallClock startedAt={startedAt} />
                {`, ${people.length} ${people.length === 1 ? "person" : "people"}`}
              </>
            )}
          </p>
        </div>
        {phase === "in" && (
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
      {/* Of its own, so that everybody is heard when the pictures are not shown. */}
      {phase === "in" &&
        people.flatMap((one) =>
          one.sounds.map((track) => (
            <Sound key={`${one.id} ${track.sid}`} track={track} />
          ))
        )}
      {isLarge && (
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2">
          {screens.map((one) => (
            <div
              key={`screen ${one.id}`}
              className="relative min-h-[50%] flex-1 overflow-hidden rounded-lg bg-black"
            >
              <Picture
                track={one.screen!}
                label={`Screen of ${one.name || "somebody"}`}
                className="size-full object-contain"
              />
            </div>
          ))}
          <ul
            className={cn(
              "grid min-h-0 flex-1 auto-rows-[minmax(8rem,1fr)] gap-2",
              people.length === 1
                ? "grid-cols-1"
                : people.length <= 4
                  ? "grid-cols-1 sm:grid-cols-2"
                  : "grid-cols-2 lg:grid-cols-3"
            )}
          >
            {people.map((one) => (
              <Tile key={one.id} person={one} />
            ))}
          </ul>
        </div>
      )}
      {phase !== "over" && (
        <footer className="flex items-center justify-center gap-2 p-3">
          <Button
            size="icon-lg"
            variant={hasMicrophone ? "outline" : "secondary"}
            className="rounded-full"
            disabled={!me}
            aria-label={
              hasMicrophone ? "Turn my microphone off" : "Turn my microphone on"
            }
            onClick={() => say(switchMine("Microphone"))}
          >
            {hasMicrophone ? <MicIcon /> : <MicOffIcon />}
          </Button>
          <Button
            size="icon-lg"
            variant={hasCamera ? "secondary" : "outline"}
            className="rounded-full"
            disabled={!me}
            aria-label={hasCamera ? "Turn my camera off" : "Turn my camera on"}
            onClick={() => say(switchMine("Camera"))}
          >
            {hasCamera ? <VideoIcon /> : <VideoOffIcon />}
          </Button>
          {canShareScreen() && (
            <Button
              size="icon-lg"
              variant={hasScreen ? "secondary" : "outline"}
              className="rounded-full"
              disabled={!me}
              aria-label={hasScreen ? "Stop showing my screen" : "Show my screen"}
              onClick={() => say(switchMine("ScreenShare"))}
            >
              <MonitorUpIcon />
            </Button>
          )}
          <Button
            size="icon-lg"
            variant="destructive"
            className="rounded-full"
            aria-label="Leave the call"
            onClick={leaveRoom}
          >
            <PhoneOffIcon />
          </Button>
        </footer>
      )}
      {isLarge && (
        <p className="pb-2 text-center text-xs text-muted-foreground">
          End-to-end encrypted. Nobody records it.
        </p>
      )}
    </section>
  )
}

function Tile({ person }: { person: InRoom }) {
  const { camera, isMe } = person
  const known = useCaller(person.id)
  const name = isMe ? "You" : known?.name || person.name || "Somebody"
  return (
    <li
      className={cn(
        "relative flex items-center justify-center overflow-hidden rounded-lg bg-muted",
        person.isSpeaking && "ring-2 ring-primary"
      )}
    >
      {camera ? (
        <Picture
          track={camera}
          label={isMe ? "My video" : `Video of ${name}`}
          className={cn(
            "absolute inset-0 size-full object-cover",
            isMe && "-scale-x-100"
          )}
        />
      ) : (
        <PersonAvatar person={known} name={name} className="size-16 text-xl" />
      )}
      <p className="absolute bottom-2 left-2 flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-md bg-background/90 px-2 py-0.5 text-xs">
        <span className="truncate">{name}</span>
        {person.isMuted && (
          <MicOffIcon role="img" aria-label="Microphone off" className="size-3" />
        )}
      </p>
    </li>
  )
}

function useTrack<Element extends HTMLMediaElement>(track: Track) {
  return useCallback(
    (element: Element) => {
      track.attach(element)
      return () => void track.detach(element)
    },
    [track]
  )
}

function Sound({ track }: { track: Track }) {
  return <audio ref={useTrack<HTMLAudioElement>(track)} />
}

function Picture({
  track,
  label,
  className,
}: {
  track: Track
  label: string
  className?: string
}) {
  return (
    <video
      ref={useTrack<HTMLVideoElement>(track)}
      aria-label={label}
      muted
      playsInline
      className={className}
    />
  )
}
