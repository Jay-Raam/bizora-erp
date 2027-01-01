import type { Participant, Track as MediaTrack } from "livekit-client"
import { JoinChatRoomDocument, StartChatRoomDocument } from "@/graphql/generated/graphql"
import { ApiError, callApi, messageOf } from "@/lib/api"
import { fromBase64, makeChatKey, toBase64 } from "@/shared/chat/crypto"
import { useCall } from "@/stores/call"
import { NO_ROOM, useRoom, type InRoom, type RoomCall } from "@/stores/room"
import { sendContent, type InChat, type Place } from "../chat-device"

/**
 * A call of several people goes through LiveKit, because every device sending to every other one
 * would be too much for a phone. Each device encrypts before it sends. The key is inside a message
 * of the chat, so LiveKit passes on what it cannot open.
 */

const set = useRoom.setState
const get = useRoom.getState
const SHOW_REASON = 3_000

export type Ticket = { id: string; url: string; ticket: string }

export const isInCall = () =>
  !["none", "over"].includes(useCall.getState().phase) ||
  !["none", "over"].includes(get().phase)

/** Which attempt is the newest. An older one that is still loading then gives up. */
let attempt = 0

async function enter(
  call: RoomCall,
  { url, ticket }: Ticket,
  key: string,
  video: boolean
) {
  const mine = ++attempt
  set({ ...NO_ROOM, phase: "joining", call })
  try {
    // Loaded only for a group call. It is larger than the rest of the page.
    const { Room, RoomEvent, ExternalE2EEKeyProvider, DisconnectReason, Track } =
      await import("livekit-client")
    const keyProvider = new ExternalE2EEKeyProvider()
    await keyProvider.setKey(fromBase64(key).buffer)
    const worker = new Worker(new URL("./encryption.worker.ts", import.meta.url), {
      type: "module",
    })
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      encryption: { keyProvider, worker },
    })
    const isOn = () => attempt === mine
    const trackOf = (person: Participant, source: MediaTrack.Source) => {
      const publication = person.getTrackPublication(source)
      return publication && !publication.isMuted ? (publication.track ?? null) : null
    }
    const readPerson = (person: Participant): InRoom => {
      const isMe = person === room.localParticipant
      const { Microphone, Camera, ScreenShare, ScreenShareAudio } = Track.Source
      return {
        id: person.identity,
        name: person.name ?? "",
        isMe,
        isSpeaking: person.isSpeaking,
        isMuted: !person.isMicrophoneEnabled,
        camera: trackOf(person, Camera),
        screen: trackOf(person, ScreenShare),
        sounds: isMe
          ? []
          : [Microphone, ScreenShareAudio].flatMap(
              (source) => trackOf(person, source) ?? []
            ),
      }
    }
    const changed = () => {
      if (!isOn()) return
      const all = [room.localParticipant, ...room.remoteParticipants.values()]
      set({ people: all.map(readPerson) })
    }
    for (const event of [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.ActiveSpeakersChanged,
      RoomEvent.ParticipantEncryptionStatusChanged,
    ] as const)
      room.on(event, changed)
    room.on(RoomEvent.Reconnecting, () => isOn() && set({ isWeak: true }))
    room.on(RoomEvent.Reconnected, () => isOn() && set({ isWeak: false }))
    room.on(RoomEvent.Disconnected, (reason) => {
      worker.terminate()
      if (!isOn()) return
      const isLeaving = reason === DisconnectReason.CLIENT_INITIATED
      const isTwice = reason === DisconnectReason.DUPLICATE_IDENTITY
      over(
        isLeaving
          ? "You left the call."
          : isTwice
            ? "You joined on another device."
            : "The connection was lost."
      )
    })
    await room.setE2EEEnabled(true)
    await room.connect(url, ticket)
    if (!isOn()) return void room.disconnect()
    set({ phase: "in", room, startedAt: Date.now() })
    changed()
    await room.localParticipant.setMicrophoneEnabled(true)
    if (video) await room.localParticipant.setCameraEnabled(true)
  } catch (error) {
    if (attempt !== mine) return
    const { room } = get()
    if (room) {
      // In the call, only without a microphone or camera. Listening works.
      throw new ApiError(
        "Allow the microphone and camera for Bizora in your browser. You can listen meanwhile.",
        "NOT_ALLOWED"
      )
    }
    over("The call could not be reached.")
    throw error instanceof ApiError
      ? error
      : new ApiError(
          "The call could not be reached. The free minutes of this month may be used up.",
          "UNAVAILABLE"
        )
  }
}

function over(reason: string) {
  const { call } = get()
  attempt++
  set({ ...NO_ROOM, phase: "over", call, reason })
  setTimeout(() => {
    if (get().phase === "over" && get().call?.id === call?.id) set(NO_ROOM)
  }, SHOW_REASON)
}

export const newRoomKey = () => toBase64(makeChatKey())

/** Starts a call in a chat, and writes the invitation with the key into it. */
export async function startRoom(
  inChat: InChat,
  name: string,
  video: boolean,
  onInvited: () => void
): Promise<string | null> {
  if (isInCall()) return "You are in a call already."
  try {
    const { at, chatId } = inChat
    const { startChatRoom } = await callApi(StartChatRoomDocument, { at, chatId })
    const { id } = startChatRoom
    const key = newRoomKey()
    await sendContent(inChat, crypto.randomUUID(), {
      text: "",
      call: { video, seconds: null, room: { id, key } },
    })
    onInvited()
    await enter({ id, chatId, name }, startChatRoom, key, video)
    return null
  } catch (error) {
    return messageOf(error)
  }
}

/** A call between two that their networks block. It goes on here instead. */
export async function goOnInRoom(
  inChat: InChat,
  { chatId, name, video }: { chatId: string; name: string; video: boolean },
  tellThem: (room: { id: string; key: string }) => Promise<unknown>,
  onReady: () => void
) {
  const { startChatRoom } = await callApi(StartChatRoomDocument, {
    at: inChat.at,
    chatId,
  })
  const room = { id: startChatRoom.id, key: newRoomKey() }
  await tellThem(room)
  onReady()
  await enter({ id: room.id, chatId, name }, startChatRoom, room.key, video)
}

export async function joinRoom(
  at: Place,
  call: RoomCall,
  key: string,
  video: boolean
): Promise<string | null> {
  if (isInCall()) return "You are in a call already."
  try {
    const { joinChatRoom } = await callApi(JoinChatRoomDocument, { at, id: call.id })
    await enter(call, joinChatRoom, key, video)
    return null
  } catch (error) {
    return messageOf(error)
  }
}

export function leaveRoom() {
  const { room, phase } = get()
  if (room) void room.disconnect()
  else if (phase === "joining") over("You left the call.")
}

/** Runs one of the switches of the person's own microphone, camera or screen. */
export async function switchMine(
  what: "Microphone" | "Camera" | "ScreenShare"
): Promise<string | null> {
  const me = get().room?.localParticipant
  if (!me) return null
  const isOn = {
    Microphone: me.isMicrophoneEnabled,
    Camera: me.isCameraEnabled,
    ScreenShare: me.isScreenShareEnabled,
  }[what]
  try {
    await me[`set${what}Enabled`](!isOn)
  } catch (error) {
    // For the screen, saying no to the browser's question is an answer, not a problem.
    if (what !== "ScreenShare" || !(error instanceof DOMException))
      return "Allow the microphone and camera for Bizora in your browser, then try again."
  }
  return null
}
