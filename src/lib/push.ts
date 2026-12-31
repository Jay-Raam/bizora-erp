import {
  PushDeviceKnownDocument,
  PushKeyDocument,
  RemovePushDeviceDocument,
  SavePushDeviceDocument,
} from "@/graphql/generated/graphql"
import { ApiError, callApi } from "./api"

/**
 * "on"       this browser shows notifications for this person
 * "off"      it could
 * "blocked"  the person said no to the browser, and only they can change that there
 * "install"  an iPhone or iPad, where the app has to be on the Home Screen first
 * "never"    this browser cannot
 */
export type PushState = "on" | "off" | "blocked" | "install" | "never"

const isApplePhone = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  // An iPad says that it is a Mac.
  (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1)

const isInstalled = () => window.matchMedia("(display-mode: standalone)").matches

async function findSubscription() {
  const worker = await navigator.serviceWorker.getRegistration()
  return (await worker?.pushManager.getSubscription()) ?? null
}

/** Also ends what somebody else left behind in this browser. */
export async function readPushState(): Promise<PushState> {
  if (isApplePhone() && !isInstalled()) return "install"
  if (!(
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  ))
    return "never"
  if (Notification.permission === "denied") return "blocked"
  const subscription = await findSubscription()
  if (!subscription || Notification.permission !== "granted") return "off"
  const { endpoint } = subscription
  const { pushDeviceKnown } = await callApi(PushDeviceKnownDocument, { endpoint })
  if (pushDeviceKnown) return "on"
  await subscription.unsubscribe()
  return "off"
}

const toBytes = (text: string) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (letter) =>
    letter.charCodeAt(0)
  )
const toText = (bytes: ArrayBuffer | null) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes ?? new ArrayBuffer(0))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")

async function save(subscription: PushSubscription) {
  await callApi(SavePushDeviceDocument, {
    endpoint: subscription.endpoint,
    publicKey: toText(subscription.getKey("p256dh")),
    secret: toText(subscription.getKey("auth")),
  })
}

/** Call from a button: browsers ask the person only then. */
export async function turnPushOn(): Promise<void> {
  if ((await Notification.requestPermission()) !== "granted")
    throw new ApiError("Your browser was told not to show notifications.", "NOT_ALLOWED")
  const { pushKey } = await callApi(PushKeyDocument, {})
  await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" })
  const worker = await navigator.serviceWorker.ready
  const subscription = await worker.pushManager
    .subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(pushKey) })
    .catch(() => {
      throw new ApiError(
        "The browser could not reach its notification service. Try again later.",
        "OFFLINE"
      )
    })
  try {
    await save(subscription)
  } catch (error) {
    await subscription.unsubscribe()
    throw error
  }
}

export async function turnPushOff(): Promise<void> {
  if (!("serviceWorker" in navigator)) return
  const subscription = await findSubscription()
  if (!subscription) return
  await callApi(RemovePushDeviceDocument, { endpoint: subscription.endpoint }).catch(
    () => {}
  )
  await subscription.unsubscribe()
}

/** Ties the browser to the sign-in of today, so that ending that one ends the notifications. */
export async function keepPushGoing(): Promise<void> {
  if ((await readPushState()) !== "on") return
  const subscription = await findSubscription()
  if (subscription) await save(subscription)
}

/** Takes away what is still on the screen of a chat that was read. */
export async function clearNotices(tag: string): Promise<void> {
  if (!("serviceWorker" in navigator)) return
  const worker = await navigator.serviceWorker.getRegistration()
  for (const notice of (await worker?.getNotifications({ tag })) ?? []) notice.close()
}

/** The number on the icon of the installed app. */
export function showBadge(count: number) {
  if (!("setAppBadge" in navigator)) return
  const done = count > 0 ? navigator.setAppBadge(count) : navigator.clearAppBadge()
  done.catch(() => {})
}
