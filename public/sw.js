/*
 * Shows notifications while the app is closed. It keeps no pages and no data: everything else goes
 * to the server as if this were not here.
 */

const isApple = /^((?!chrome|android).)*safari/i.test(self.navigator.userAgent)

self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()))

self.addEventListener("push", (event) => {
  const notice = event.data ? event.data.json() : null
  if (notice) event.waitUntil(show(notice))
})

async function show({ title, body, path, tag, badge }) {
  if (self.navigator.setAppBadge) await self.navigator.setAppBadge(badge).catch(() => {})
  const pages = await self.clients.matchAll({ type: "window", includeUncontrolled: true })
  // The app says it itself then. Apple takes the permission away from apps that show nothing.
  const isLooking = pages.some(
    (page) => page.visibilityState === "visible" && page.focused
  )
  // Of a meeting that begins soon nobody would hear otherwise.
  if (isLooking && !isApple && !tag.startsWith("meeting")) return
  await self.registration.showNotification(title, {
    body,
    tag,
    renotify: true,
    // A call stays on the screen until somebody answers or it is over.
    requireInteraction: tag.startsWith("call"),
    vibrate: tag.startsWith("call") ? [400, 200, 400, 200, 400] : undefined,
    icon: "/icons/icon-192.png",
    data: { path },
  })
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const { path } = event.notification.data ?? {}
  // Only pages of the app itself.
  if (typeof path === "string" && path.startsWith("/o/")) event.waitUntil(open(path))
})

async function open(path) {
  const pages = await self.clients.matchAll({ type: "window" })
  const [page] = pages
  if (page) {
    const shown = await page.navigate(path).catch(() => null)
    if (shown) return shown.focus()
  }
  return self.clients.openWindow(path)
}
