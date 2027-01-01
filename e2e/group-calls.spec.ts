import { expect, test, type Locator, type Page } from "@playwright/test"
import { makeChatCompany } from "./chat-company"
import { checkPage } from "./helpers"

const picture = async (page: Page, name: string) => {
  if (process.env.PICTURES)
    await page.screenshot({
      path: `${process.env.PICTURES}/${test.info().project.name}-${name}.png`,
    })
}

/** Moves, and is not only a black or frozen picture. */
async function expectMoving(video: Locator) {
  await expect(video).toBeVisible()
  const width = () => video.evaluate((element: HTMLVideoElement) => element.videoWidth)
  await expect.poll(width, { timeout: 30_000 }).toBeGreaterThan(0)
  const time = () => video.evaluate((element: HTMLVideoElement) => element.currentTime)
  const before = await time()
  await expect.poll(time).toBeGreaterThan(before)
}

// A camera and a microphone that are acted, and nobody who has to allow them.
test.use({
  launchOptions: {
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
    ],
  },
})

// Needs an account at LiveKit, which GitHub does not have.
test.skip(!process.env.LIVEKIT_URL, "No LiveKit is set up")

test("a group call, and a call between two that goes on there when networks block it", async ({
  page: owner,
  browser,
}) => {
  test.setTimeout(300_000)
  const { home, guest, context, problems } = await makeChatCompany(owner, browser)
  const group = `Call test ${Date.now()}`
  await owner.goto(`${home}/chat`)
  await owner.getByRole("button", { name: "New group" }).click()
  const dialog = owner.getByRole("dialog")
  await dialog.getByLabel("Group name").fill(group)
  await dialog.getByRole("checkbox", { name: /Guna Guest/ }).click()
  await dialog.getByRole("button", { name: "Make group" }).click()
  await owner.getByRole("button", { name: `Start a video call in ${group}` }).click()
  const callOf = (who: Page) => who.getByRole("region", { name: `Group call ${group}` })
  await expect(callOf(owner).getByText(/1 person/)).toBeVisible({ timeout: 30_000 })
  await expectMoving(callOf(owner).getByLabel("My video"))

  await guest.goto(`${home}/chat`)
  await guest.getByRole("link", { name: new RegExp(group) }).click()
  await expect(guest.getByText("One person is in a call")).toBeVisible({
    timeout: 30_000,
  })
  await checkPage(guest)
  await picture(guest, "group-call-bar")
  await guest.getByRole("button", { name: "Join with camera" }).click()
  // Each sees the other. Without the right key on both sides there would be no picture.
  await expectMoving(callOf(guest).getByLabel("Video of Nila Owner"))
  await expectMoving(callOf(owner).getByLabel("Video of Guna Guest"))
  await expect(callOf(owner).getByText(/2 people/)).toBeVisible()
  await callOf(guest).getByRole("button", { name: "Turn my microphone off" }).click()
  await expect(callOf(owner).getByLabel("Microphone off")).toBeVisible()
  await checkPage(owner)
  await picture(owner, "group-call")
  await callOf(guest).getByRole("button", { name: "Leave the call" }).click()
  await expect(callOf(guest).getByText("You left the call.")).toBeVisible()
  await expect(callOf(owner).getByText(/1 person/)).toBeVisible()
  await callOf(owner).getByRole("button", { name: "Leave the call" }).click()
  await expect(callOf(owner)).toBeHidden()

  // Networks that block a direct call: the browser is told to use only ways that do not exist.
  for (const who of [owner, guest])
    await who.addInitScript(() => {
      const Real = window.RTCPeerConnection
      window.RTCPeerConnection = class extends Real {
        constructor(settings?: RTCConfiguration) {
          const isDirect = JSON.stringify(settings ?? {}).includes("stun.cloudflare.com")
          super(isDirect ? { ...settings, iceTransportPolicy: "relay" } : settings)
        }
      }
    })
  await guest.goto(home)
  await owner.goto(`${home}/chat`)
  await owner.locator("a[href*='?with=']").filter({ hasText: "Guna Guest" }).click()
  await owner.getByRole("button", { name: "Video call with Guna Guest" }).click()
  await guest.getByRole("button", { name: "Answer with camera" }).click()
  const [a, b] = [
    owner.getByRole("region", { name: "Group call Guna Guest" }),
    guest.getByRole("region", { name: "Group call Nila Owner" }),
  ]
  await expect(b).toBeVisible({ timeout: 60_000 })
  await expectMoving(b.getByLabel("Video of Nila Owner"))
  await expectMoving(a.getByLabel("Video of Guna Guest"))
  await a.getByRole("button", { name: "Leave the call" }).click()
  await b.getByRole("button", { name: "Leave the call" }).click()
  for (const list of problems) expect(list).toEqual([])
  await context.close()
})
