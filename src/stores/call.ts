import { create } from "zustand"

export type Shows = "nothing" | "camera" | "screen"

export type Call = {
  id: string
  chatId: string
  personId: string
  name: string
  /** What it was started as. The camera can go on and off at any time. */
  video: boolean
  outgoing: boolean
}

type CallStore = {
  phase: "none" | "calling" | "ringing" | "connecting" | "talking" | "over"
  call: Call | null
  /** Why it ended, in words for the person. */
  reason: string
  startedAt: number
  /** The line broke for a moment. */
  isWeak: boolean
  muted: boolean
  shows: Shows
  theirs: { muted: boolean; shows: Shows }
  /** What this device sends to show, for the small picture of oneself. */
  mine: MediaStream | null
  /** What arrives from the other side. */
  remote: MediaStream | null
}

export const NO_CALL: CallStore = {
  phase: "none",
  call: null,
  reason: "",
  startedAt: 0,
  isWeak: false,
  muted: false,
  shows: "nothing",
  theirs: { muted: false, shows: "nothing" },
  mine: null,
  remote: null,
}

export const useCall = create<CallStore>(() => NO_CALL)
