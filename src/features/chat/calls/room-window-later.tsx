"use client"

import dynamic from "next/dynamic"
import { useRoom } from "@/stores/room"

const RoomWindow = dynamic(() => import("./room-window").then((all) => all.RoomWindow), {
  ssr: false,
})

/** The window with its large library is loaded when the first group call begins. */
export function RoomWindowLater() {
  const isNeeded = useRoom((state) => state.phase !== "none")
  return isNeeded ? <RoomWindow /> : null
}
