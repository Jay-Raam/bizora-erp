import { expect, test, type Page } from "@playwright/test"
import { checkPage } from "./helpers"

const picture = async (page: Page, name: string) => {
  if (process.env.PICTURES)
    await page.screenshot({
      path: `${process.env.PICTURES}/${test.info().project.name}-${name}.png`,
    })
}

/** Real calls between two browsers, with a camera and a microphone that are acted. */
export async function tryCalls(owner: Page, guest: Page, home: string) {
  const messages = (who: Page) => who.getByRole("log", { name: "Messages" })
  await owner.goto(`${home}/chat`)
  await owner.locator("a[href*='?with=']").filter({ hasText: "Guna Guest" }).click()
  // The other one is somewhere else in the app.
  await guest.goto(home)
  await expect(guest.getByRole("heading", { level: 1 })).toBeVisible()
  const ringing = guest.getByRole("dialog")
  const callOf = (who: Page, name: string) =>
    who.getByRole("region", { name: `Call with ${name}` })
  const mine = callOf(owner, "Guna Guest")
  const theirs = callOf(guest, "Nila Owner")

  await owner.getByRole("button", { name: "Call Guna Guest", exact: true }).click()
  await expect(mine.getByText("Calling")).toBeVisible()
  await expect(ringing.getByText("Incoming voice call")).toBeVisible()
  await checkPage(guest)
  await picture(guest, "call-ringing")
  await ringing.getByRole("button", { name: "Answer", exact: true }).click()
  await expect(mine.getByText(/^0:0[2-9]/)).toBeVisible()
  await expect(theirs.getByText(/^0:0[2-9]/)).toBeVisible()
  // Sound really arrives, and does not only pretend to.
  const arrives = await guest.evaluate(() => {
    const stream = document.querySelector("section audio") as HTMLAudioElement
    const [track] = (stream.srcObject as MediaStream).getAudioTracks()
    return track.readyState === "live" && !track.muted
  })
  expect(arrives).toBe(true)

  // The camera goes on in the middle of the call, and the microphone off.
  await theirs.getByRole("button", { name: "Turn my camera on" }).click()
  const video = mine.getByLabel("Video of Guna Guest")
  await expect(video).toBeVisible()
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.videoWidth))
    .toBeGreaterThan(0)
  const started = await video.evaluate((element: HTMLVideoElement) => element.currentTime)
  await expect
    .poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeGreaterThan(started)
  await theirs.getByRole("button", { name: "Turn my microphone off" }).click()
  await expect(mine.getByText(/microphone off/)).toBeVisible()
  await checkPage(owner)
  await picture(owner, "call-video")
  // Work goes on beside the call, also on another page.
  await mine.getByRole("button", { name: "Make the call small" }).click()
  await owner.getByRole("link", { name: "Chat", exact: true }).first().click()
  await expect(mine.getByRole("button", { name: "Hang up" })).toBeVisible()
  await theirs.getByRole("button", { name: "Hang up" }).click()
  await expect(mine.getByText("Call ended.")).toBeVisible()
  await expect(mine).toBeHidden()

  await owner.locator("a[href*='?with=']").filter({ hasText: "Guna Guest" }).click()
  await expect(messages(owner).getByText(/^Voice call, 0:\d\d/)).toBeVisible()
  await owner.getByRole("button", { name: "Video call with Guna Guest" }).click()
  await expect(ringing.getByText("Incoming video call")).toBeVisible()
  await ringing.getByRole("button", { name: "Decline" }).click()
  await expect(mine.getByText("Declined.")).toBeVisible()
  await expect(messages(owner).getByText("Missed video call")).toBeVisible()
  await expect(theirs).toBeHidden()

  // Both see each other from the start.
  await owner.getByRole("button", { name: "Video call with Guna Guest" }).click()
  await ringing.getByRole("button", { name: "Answer with camera" }).click()
  await expect(theirs.getByLabel("Video of Nila Owner")).toBeVisible()
  await expect(mine.getByLabel("Video of Guna Guest")).toBeVisible()
  await checkPage(guest)
  // Closing the window hangs up too.
  await guest.goto("about:blank")
  await expect(mine.getByText("Call ended.")).toBeVisible()
}
