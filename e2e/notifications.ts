import { expect, type Page } from "@playwright/test"
import { checkPage } from "./helpers"

declare const PushEvent: new (type: string, init: { data: string }) => Event

/**
 * A test browser has no notification service behind it, so subscribing is acted. The rest is real:
 * the question, the server, the service worker, and a message pushed to it.
 */
export async function tryNotifications(page: Page, home: string) {
  const context = page.context()
  const { origin, pathname } = new URL(home)
  await context.grantPermissions(["notifications"], { origin })
  await page.addInitScript(() => {
    if (typeof PushManager === "undefined") return
    const point = new Uint8Array(65).fill(7)
    const acted = {
      endpoint: "https://fcm.googleapis.com/fcm/send/acted-in-a-test",
      getKey: (name: string) => (name === "auth" ? new Uint8Array(16) : point).buffer,
      unsubscribe: async () => {
        localStorage.removeItem("acted")
        return true
      },
    } as unknown as PushSubscription
    PushManager.prototype.subscribe = async () => {
      localStorage.setItem("acted", "1")
      return acted
    }
    PushManager.prototype.getSubscription = async () =>
      localStorage.getItem("acted") ? acted : null
  })
  const openSettings = async () => {
    await page.getByRole("button", { name: "Chat settings" }).click()
    await page.getByRole("menuitem", { name: "Notifications" }).click()
  }
  await page.goto(`${home}/chat`)
  // The small browser on GitHub refuses notifications for good, whatever a test allows. Then the
  // app has to say so, and must not offer what cannot work.
  const permission = await page.evaluate(() => Notification.permission)
  if (permission === "denied") {
    await openSettings()
    await expect(page.getByText("told not to show notifications")).toBeVisible()
    await expect(page.getByRole("button", { name: /^Turn on/ })).toHaveCount(0)
    return checkPage(page)
  }
  await page.getByRole("button", { name: "Turn on notifications" }).click()
  await expect(page.getByText("Notifications are on")).toBeVisible()
  await expect(page.getByRole("button", { name: "Turn on notifications" })).toBeHidden()
  await page.reload()
  await openSettings()
  await expect(
    page.getByRole("button", { name: "Turn off on this device" })
  ).toBeVisible()
  await checkPage(page)

  const [worker] = context.serviceWorkers()
  const push = (tag: string) =>
    worker.evaluate(
      (text) => {
        self.dispatchEvent(new PushEvent("push", { data: text }))
      },
      JSON.stringify({
        title: "Nila Owner",
        body: "2 new messages",
        path: `${pathname}/chat`,
        tag,
        badge: 2,
      })
    )
  const shown = () =>
    worker.evaluate(async () => {
      const scope = globalThis as unknown as { registration: ServiceWorkerRegistration }
      const notices = await scope.registration.getNotifications()
      return notices.map(({ title, body, tag }) => ({ title, body, tag }))
    })
  // While somebody looks at the app, the app says it itself.
  await push("looking")
  await page.waitForTimeout(1_000)
  expect(await shown()).toEqual([])
  await page.goto("about:blank")
  await push("closed")
  await expect
    .poll(shown)
    .toEqual([{ title: "Nila Owner", body: "2 new messages", tag: "closed" }])

  await page.goto(`${home}/chat`)
  await openSettings()
  await page.getByRole("button", { name: "Turn off on this device" }).click()
  await expect(page.getByRole("button", { name: "Turn on on this device" })).toBeVisible()
}
