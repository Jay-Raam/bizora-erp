import type { Room, Track } from "livekit-client"
import { create } from "zustand"

/** A call of several people. */
export type RoomCall = { id: string; chatId: string; name: string }

/** One person as they are now. Made new after every change, so that the page notices. */
export type InRoom = {
  id: string
  name: string
  isMe: boolean
  isSpeaking: boolean
  isMuted: boolean
  camera: Track | null
  screen: Track | null
  /** What is to be heard of them. Empty for oneself. */
  sounds: Track[]
}

type RoomStore = {
  phase: "none" | "joining" | "in" | "over"
  call: RoomCall | null
  room: Room | null
  reason: string
  startedAt: number
  isWeak: boolean
  /** Everybody in the call, oneself first. */
  people: InRoom[]
}

export const NO_ROOM: RoomStore = {
  phase: "none",
  call: null,
  room: null,
  reason: "",
  startedAt: 0,
  isWeak: false,
  people: [],
}
export const useRoom = create<RoomStore>(() => NO_ROOM)
