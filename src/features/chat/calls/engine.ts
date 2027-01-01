import { RingPersonDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import {
  RING_SECONDS,
  type CallSignal,
  type NewCallSignal,
} from "@/shared/chat/chat.schema"
import { NO_CALL, useCall, type Call, type Shows } from "@/stores/call"
import { useRoom } from "@/stores/room"
import { useChatLine } from "@/stores/chat-line"
import { sendContent, type InChat } from "../chat-device"
import { makeSeal, THIS_WINDOW, type Heard, type Seal } from "./signals"
import { startTones } from "./tones"

/**
 * One call between two people. Sound and pictures go from device to device, encrypted by the
 * browser (DTLS-SRTP) with keys that only the two have. Nothing passes our server, and nothing is
 * recorded. There is one call in a window at a time.
 */

/** Tells a device its own address on the internet. It never sees the call. */
const ICE_SERVERS = [{ urls: "stun:stun.cloudflare.com:3478" }]
const RING_AGAIN = 3_000
/** Three rings that did not come: the other side gave up, or its window was closed. */
const RINGING_ENDS = 3.5 * RING_AGAIN
const CONNECT_WITHIN = 25_000
/** A ring that was kept back and sent again later is of no use to anybody. Clocks differ a bit. */
const RING_IS_OLD = 2 * 60_000
const SHOW_REASON = 3_000

type Running = {
  call: Call
  inChat: InChat
  seal: Seal | null
  /** The window on the other side that answered. */
  peer: string | null
  line: RTCPeerConnection | null
  /** Signals leave, and are worked on, one after the other. */
  sending: Promise<unknown>
  hearing: Promise<unknown>
  waitingWays: RTCIceCandidateInit[]
  triedAgain: boolean
  /** To be undone when the ringing ends, and when the call ends. */
  ringing: Set<() => void>
  undo: Set<() => void>
  /** Goes on through LiveKit. Left out where that is not set up. */
  goOn?: GoOn
  /** Takes this side along when the other one goes on there. */
  onRoom?: OnRoom
  /** After the message about the call was written. */
  onLogged: () => void
}

type RoomKey = { id: string; key: string }
type GoOn = (
  inChat: InChat,
  about: { chatId: string; name: string; video: boolean },
  tellThem: (room: RoomKey) => Promise<unknown>,
  onReady: () => void
) => Promise<void>
type OnRoom = (
  room: { id: string; chatId: string; name: string },
  key: string,
  video: boolean
) => void

let running: Running | null = null
/** Asked again after every wait, because the call may be over by then. */
const isOn = (run: Running) => running === run
const set = useCall.setState
const isInRoom = () => !["none", "over"].includes(useRoom.getState().phase)
const get = useCall.getState

const VIDEO: MediaTrackConstraints = {
  width: { ideal: 1280 },
  height: { ideal: 720 },
  facingMode: "user",
}
const SOUND: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true }

function whyNoMedia(error: unknown): string {
  const name = error instanceof DOMException ? error.name : ""
  if (name === "NotAllowedError")
    return "Allow the microphone and camera for Bizora in your browser, then try again."
  if (name === "NotFoundError") return "No microphone or camera was found."
  if (name === "NotReadableError")
    return "Another program is using the microphone or camera."
  return "The microphone or camera could not be started."
}

/** The microphone always. Without a camera a video call goes on with sound. */
async function openMedia(video: boolean): Promise<MediaStream> {
  if (!video) return navigator.mediaDevices.getUserMedia({ audio: SOUND })
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: SOUND, video: VIDEO })
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError") throw error
    return navigator.mediaDevices.getUserMedia({ audio: SOUND })
  }
}

const stopAll = (stream: MediaStream | null) =>
  stream?.getTracks().forEach((track) => track.stop())

function after(when: Set<() => void>, wait: number, work: () => void) {
  const timer = setTimeout(work, wait)
  const undo = () => clearTimeout(timer)
  when.add(undo)
  return undo
}

function clear(all: Set<() => void>) {
  for (const undo of all) undo()
  all.clear()
}

function say(run: Running, signal: NewCallSignal): Promise<unknown> {
  run.sending = run.sending
    .then(async () => {
      run.seal ??= await makeSeal(run.inChat, run.call.id)
      const sealed = await run.seal(signal)
      const { chatId, personId } = run.call
      useChatLine.getState().tell({ type: "call", chat: chatId, to: [personId], sealed })
    })
    .catch(() => {})
  return run.sending
}

function begin(call: Call, inChat: InChat, onLogged: () => void): Running {
  const run: Running = {
    call,
    inChat,
    seal: null,
    peer: null,
    line: null,
    sending: Promise.resolve(),
    hearing: Promise.resolve(),
    waitingWays: [],
    triedAgain: false,
    ringing: new Set(),
    undo: new Set(),
    onLogged,
  }
  running = run
  set({ ...NO_CALL, call, phase: call.outgoing ? "calling" : "ringing" })
  const leave = () => void say(run, { type: "end" })
  window.addEventListener("pagehide", leave)
  run.undo.add(() => window.removeEventListener("pagehide", leave))
  return run
}

/** Lets go of everything, and shows for a moment why. */
function finish(run: Running, reason: string) {
  if (!isOn(run)) return
  running = null
  clear(run.ringing)
  clear(run.undo)
  run.line?.close()
  const { mine, startedAt } = get()
  stopAll(mine)
  const seconds = startedAt > 0 ? Math.round((Date.now() - startedAt) / 1000) : null
  set({ ...NO_CALL, phase: "over", call: run.call, reason })
  setTimeout(() => {
    if (running === null && get().call?.id === run.call.id) set(NO_CALL)
  }, SHOW_REASON)
  // Only one of the two writes it down.
  if (!run.call.outgoing) return
  const { video } = run.call
  sendContent(run.inChat, crypto.randomUUID(), { text: "", call: { video, seconds } })
    .then(run.onLogged)
    .catch(() => {})
}

export async function startCall(
  call: Omit<Call, "id" | "outgoing">,
  inChat: InChat,
  onLogged: () => void,
  goOn?: GoOn
): Promise<string | null> {
  if (running || isInRoom()) return "You are in a call already."
  const run = begin(
    { ...call, id: crypto.randomUUID(), outgoing: true },
    inChat,
    onLogged
  )
  run.goOn = goOn
  try {
    const mine = await openMedia(call.video)
    if (!isOn(run)) {
      stopAll(mine)
      return null
    }
    set({ mine, shows: mine.getVideoTracks().length > 0 ? "camera" : "nothing" })
  } catch (error) {
    // Nobody was rung yet, so there is nothing to write down.
    running = null
    clear(run.undo)
    set(NO_CALL)
    return whyNoMedia(error)
  }
  run.ringing.add(startTones("outgoing"))
  const ring = () => {
    if (get().phase === "calling")
      void say(run, { type: "ring", video: call.video, at: Date.now() })
  }
  ring()
  const again = setInterval(ring, RING_AGAIN)
  run.ringing.add(() => clearInterval(again))
  after(run.ringing, RING_SECONDS * 1000, () => {
    if (get().phase !== "calling") return
    void say(run, { type: "end" })
    finish(run, "Nobody answered.")
  })
  callApi(RingPersonDocument, {
    at: inChat.at,
    id: call.chatId,
    video: call.video,
  }).catch(() => {})
  return null
}

export async function acceptCall(video: boolean): Promise<string | null> {
  const run = running
  if (!run || get().phase !== "ringing") return null
  clear(run.ringing)
  set({ phase: "connecting" })
  try {
    const mine = await openMedia(video)
    if (!isOn(run)) {
      stopAll(mine)
      return null
    }
    set({ mine, shows: mine.getVideoTracks().length > 0 ? "camera" : "nothing" })
  } catch (error) {
    void say(run, { type: "decline", busy: false })
    finish(run, whyNoMedia(error))
    return whyNoMedia(error)
  }
  void say(run, { type: "accept" })
  giveUpLater(run)
  return null
}

export function declineCall() {
  if (!running) return
  void say(running, { type: "decline", busy: false })
  finish(running, "Declined.")
}

export function hangUp() {
  if (!running) return
  void say(running, { type: "end" })
  finish(running, "Call ended.")
}

function giveUpLater(run: Running) {
  // The one who called decides. The other side waits a little longer for that.
  const wait = run.call.outgoing ? CONNECT_WITHIN : CONNECT_WITHIN + 15_000
  after(run.undo, wait, () => {
    if (get().phase === "connecting") blocked(run)
  })
}

const BLOCKED = "The networks of you two do not let a direct call through."

/** Goes on through LiveKit, where that is set up. */
function blocked(run: Running) {
  const { outgoing, video, name, chatId } = run.call
  if (!outgoing || !run.goOn) {
    void say(run, { type: "end" })
    return finish(run, BLOCKED)
  }
  const { inChat, goOn } = run
  goOn(
    inChat,
    { chatId, name, video },
    (room) => say(run, { type: "room", ...room }),
    () => finish(run, "Going on through LiveKit.")
  ).catch(() => finish(run, BLOCKED))
}

// ---------- The line between the two devices ----------

function openLine(run: Running): RTCPeerConnection {
  const line = new RTCPeerConnection({
    iceServers: ICE_SERVERS,
    bundlePolicy: "max-bundle",
  })
  run.line = line
  const remote = new MediaStream()
  line.ontrack = ({ track }) => {
    remote.addTrack(track)
    // A new object, so that the page notices.
    set({ remote: new MediaStream(remote.getTracks()) })
  }
  let ways: RTCIceCandidate[] = []
  line.onicecandidate = ({ candidate }) => {
    if (!candidate?.candidate) return
    // Several together, because the relay counts how often somebody speaks.
    if (ways.length === 0)
      after(run.undo, 150, () => {
        const candidates = ways.map(({ candidate, sdpMid, sdpMLineIndex }) => ({
          candidate,
          sdpMid,
          sdpMLineIndex,
        }))
        ways = []
        void say(run, { type: "ways", candidates })
      })
    ways.push(candidate)
  }
  line.onconnectionstatechange = () => {
    if (!isOn(run)) return
    const state = line.connectionState
    if (state === "connected") {
      if (get().phase !== "talking") set({ phase: "talking", startedAt: Date.now() })
      set({ isWeak: false })
      run.triedAgain = false
      tellState(run)
    }
    if (state === "disconnected") set({ isWeak: true })
    if (state === "failed") void failed(run, line)
  }
  return line
}

/** Looks for another way once, for example after a phone went from Wi-Fi to mobile data. */
async function failed(run: Running, line: RTCPeerConnection) {
  if (run.triedAgain) {
    if (get().phase !== "talking") return blocked(run)
    void say(run, { type: "end" })
    return finish(run, "The connection was lost.")
  }
  run.triedAgain = true
  set({ isWeak: true })
  after(run.undo, CONNECT_WITHIN, () => {
    if (line.connectionState === "connected") return
    if (get().phase === "talking") finish(run, "The connection was lost.")
    else blocked(run)
  })
  if (!run.call.outgoing) return
  const offer = await line.createOffer({ iceRestart: true })
  await line.setLocalDescription(offer)
  await say(run, { type: "offer", sdp: offer.sdp ?? "" })
}

/** The way for pictures is there from the start, so the camera can go on without a new setup. */
function putTracks(line: RTCPeerConnection) {
  const { mine } = get()
  const tracks = [mine?.getAudioTracks()[0] ?? null, mine?.getVideoTracks()[0] ?? null]
  const known = line.getTransceivers()
  return Promise.all(
    (["audio", "video"] as const).map((kind, index) => {
      const way = known[index] ?? line.addTransceiver(kind)
      way.direction = "sendrecv"
      return way.sender.replaceTrack(tracks[index])
    })
  )
}

function tellState(run: Running) {
  const { muted, shows } = get()
  void say(run, { type: "state", muted, shows })
}

// ---------- What the other side says ----------

/** What is needed to take a call: who it is, and the chat to speak in. */
export type Answer = { call: Omit<Call, "id" | "outgoing">; inChat: InChat }

/** Everything that arrives. `ring` is asked for a call that this window does not know. */
export function hearSignal(
  { callId, from, signal }: Heard,
  myId: string,
  answer: (video: boolean) => Answer,
  onLogged: () => void,
  onRoom: OnRoom
) {
  const run = running
  if (from === myId) {
    // Answered or declined in another window of this person.
    const isElsewhere =
      signal.by !== THIS_WINDOW && (signal.type === "accept" || signal.type === "decline")
    if (run?.call.id === callId && isElsewhere && get().phase === "ringing")
      finish(run, signal.type === "accept" ? "Answered on another device." : "Declined.")
    return
  }
  if (signal.type === "ring")
    return hearRing(callId, from, signal, answer, onLogged, onRoom)
  if (!run || run.call.id !== callId || run.call.personId !== from) return
  run.hearing = run.hearing.then(() => work(run, signal)).catch(() => {})
}

function hearRing(
  callId: string,
  from: string,
  signal: Extract<CallSignal, { type: "ring" }>,
  answer: (video: boolean) => Answer,
  onLogged: () => void,
  onRoom: OnRoom
) {
  if (Math.abs(Date.now() - signal.at) > RING_IS_OLD) return
  const run = running
  if (run?.call.id === callId) {
    if (get().phase === "ringing") stillRinging(run)
    return
  }
  if (isInRoom()) return sayBusy(callId, answer(signal.video))
  if (run) {
    const callsBack = run.call.personId === from && get().phase === "calling"
    // Both called at the same moment. The smaller number stays, on both sides.
    if (callsBack && callId < run.call.id) {
      const { mine } = get()
      running = null
      clear(run.ringing)
      clear(run.undo)
      stopAll(mine)
    } else {
      if (!callsBack) sayBusy(callId, answer(signal.video))
      return
    }
  }
  const { call, inChat } = answer(signal.video)
  const next = begin({ ...call, id: callId, outgoing: false }, inChat, onLogged)
  next.peer = signal.by
  next.onRoom = onRoom
  next.ringing.add(startTones("incoming"))
  stillRinging(next)
  if (run) void acceptCall(signal.video)
}

let ringingEnds: (() => void) | null = null
function stillRinging(run: Running) {
  ringingEnds?.()
  ringingEnds = after(run.ringing, RINGING_ENDS, () => {
    if (get().phase === "ringing") finish(run, "Missed call.")
  })
}

const toldBusy = new Set<string>()
function sayBusy(callId: string, { call, inChat }: Answer) {
  if (toldBusy.has(callId)) return
  toldBusy.add(callId)
  makeSeal(inChat, callId)
    .then((seal) => seal({ type: "decline", busy: true }))
    .then((sealed) =>
      useChatLine
        .getState()
        .tell({ type: "call", chat: call.chatId, to: [call.personId], sealed })
    )
    .catch(() => {})
}

async function work(run: Running, signal: CallSignal) {
  if (!isOn(run)) return
  // The first window that answers has the call. What others say does not count any more.
  if (run.peer !== null && signal.by !== run.peer) return
  const { outgoing } = run.call
  switch (signal.type) {
    case "accept": {
      if (!outgoing || get().phase !== "calling") return
      run.peer = signal.by
      clear(run.ringing)
      set({ phase: "connecting" })
      giveUpLater(run)
      const line = openLine(run)
      await putTracks(line)
      const offer = await line.createOffer()
      await line.setLocalDescription(offer)
      await say(run, { type: "offer", sdp: offer.sdp ?? "" })
      return
    }
    case "decline":
      return finish(run, signal.busy ? "In another call." : "Declined.")
    case "offer": {
      if (outgoing) return
      const line = run.line ?? openLine(run)
      await line.setRemoteDescription({ type: "offer", sdp: signal.sdp })
      await putTracks(line)
      const answer = await line.createAnswer()
      await line.setLocalDescription(answer)
      await say(run, { type: "answer", sdp: answer.sdp ?? "" })
      return addWays(run)
    }
    case "answer":
      if (!outgoing || !run.line) return
      await run.line.setRemoteDescription({ type: "answer", sdp: signal.sdp })
      return addWays(run)
    case "ways":
      run.waitingWays.push(...signal.candidates)
      return addWays(run)
    case "state":
      return set({ theirs: { muted: signal.muted, shows: signal.shows } })
    case "room": {
      const { id, key } = signal
      const { chatId, name, video } = run.call
      finish(run, "Going on through LiveKit.")
      return run.onRoom?.({ id, chatId, name }, key, video)
    }
    case "end":
      return finish(run, get().phase === "ringing" ? "Missed call." : "Call ended.")
  }
}

async function addWays(run: Running) {
  if (!run.line?.remoteDescription) return
  const ways = run.waitingWays
  run.waitingWays = []
  for (const way of ways) await run.line.addIceCandidate(way).catch(() => {})
}

// ---------- Buttons during a call ----------

export function toggleMuted() {
  const { mine, muted } = get()
  for (const track of mine?.getAudioTracks() ?? []) track.enabled = muted
  set({ muted: !muted })
  if (running) tellState(running)
}

async function show(run: Running, track: MediaStreamTrack | null, shows: Shows) {
  const { mine } = get()
  for (const old of mine?.getVideoTracks() ?? []) old.stop()
  await run.line?.getTransceivers()[1]?.sender.replaceTrack(track)
  set({
    mine: new MediaStream([...(mine?.getAudioTracks() ?? []), ...(track ? [track] : [])]),
    shows,
  })
  tellState(run)
}

export async function toggleCamera(): Promise<string | null> {
  const run = running
  if (!run) return null
  if (get().shows === "camera") {
    await show(run, null, "nothing")
    return null
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: VIDEO })
    if (!isOn(run)) stopAll(stream)
    else await show(run, stream.getVideoTracks()[0], "camera")
    return null
  } catch (error) {
    return whyNoMedia(error)
  }
}

export const canShareScreen = () =>
  typeof navigator !== "undefined" && "getDisplayMedia" in (navigator.mediaDevices ?? {})

export async function toggleScreen(): Promise<string | null> {
  const run = running
  if (!run) return null
  if (get().shows === "screen") {
    await show(run, null, "nothing")
    return null
  }
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true })
    const [track] = stream.getVideoTracks()
    if (!isOn(run)) {
      stopAll(stream)
      return null
    }
    // Ended with the button of the browser instead of ours.
    track.onended = () => {
      if (isOn(run) && get().shows === "screen") void show(run, null, "nothing")
    }
    await show(run, track, "screen")
  } catch {
    // The person closed the question of the browser. That is an answer, not a problem.
  }
  return null
}
