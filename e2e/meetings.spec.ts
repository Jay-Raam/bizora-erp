import { readFile } from "node:fs/promises"
import { expect, test, type Page } from "@playwright/test"
import { makeChatCompany } from "./chat-company"
import { checkPage } from "./helpers"

const picture = async (page: Page, name: string) => {
  if (process.env.PICTURES)
    await page.screenshot({
      path: `${process.env.PICTURES}/${test.info().project.name}-${name}.png`,
    })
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

test("a meeting is planned, joined by its link, held, moved and cancelled", async ({
  page: owner,
  browser,
}) => {
  test.setTimeout(300_000)
  const { home, guest, context, problems } = await makeChatCompany(owner, browser)
  const title = `Stock review ${Date.now()}`
  const everywhere = home.replace(/\/b\/.*/, "/b/all")

  await owner.goto(`${home}/chat`)
  await owner.getByRole("tab", { name: "Meetings" }).click()
  await expect(owner.getByText("No meeting is planned.")).toBeVisible()
  await owner.getByRole("button", { name: "New meeting" }).click()
  const dialog = owner.getByRole("dialog")
  await dialog.getByRole("button", { name: "Plan meeting" }).click()
  await expect(dialog.getByRole("alert").first()).toBeVisible()
  await dialog.getByLabel("What is it about?").fill(title)
  const tomorrow = new Date(Date.now() + 29.5 * 3_600_000).toISOString().slice(0, 10)
  await dialog.getByLabel("Day", { exact: true }).fill(tomorrow)
  await dialog.getByLabel("Time").fill("16:00")
  await checkPage(owner)
  await picture(owner, "meeting-form")
  await dialog.getByRole("button", { name: "Plan meeting" }).click()
  await expect(dialog).toBeHidden()
  await expect(owner.getByText(/4:00 pm to 4:30 pm/)).toBeVisible()
  await expect(owner.getByText(`Nila Owner planned "${title}"`)).toBeVisible()
  await checkPage(owner)
  await picture(owner, "meeting")

  const more = owner.getByRole("button", { name: "More for this meeting" })
  await more.click()
  const [download] = await Promise.all([
    owner.waitForEvent("download"),
    owner.getByRole("menuitem", { name: "Add to my calendar" }).click(),
  ])
  const calendar = await readFile(await download.path(), "utf8")
  expect(calendar).toContain(`SUMMARY:${title}`)
  expect(calendar).toContain(`DTSTART:${tomorrow.replaceAll("-", "")}T103000Z`)

  // The guest was not invited by name, and comes in with the link.
  const id = new URL(owner.url()).searchParams.get("group")!
  await guest.goto(`${everywhere}/chat?meeting=${id}`)
  await expect(guest.getByRole("heading", { name: title })).toBeVisible()
  await expect(guest.getByText("Planned by Nila Owner")).toBeVisible()
  await checkPage(guest)
  await picture(guest, "meeting-link")
  await guest.getByRole("button", { name: "Join meeting" }).click()
  await expect(guest.getByText("Guna Guest came in with the link")).toBeVisible()
  await guest.getByRole("button", { name: "More for this meeting" }).click()
  await expect(guest.getByRole("menuitem", { name: "Copy link" })).toBeVisible()
  await expect(guest.getByRole("menuitem", { name: "Cancel meeting" })).toBeHidden()
  await guest.keyboard.press("Escape")
  await expect(owner.getByText("Guna Guest came in with the link")).toBeVisible({
    timeout: 30_000,
  })

  // Needs an account at LiveKit, which GitHub does not have.
  if (process.env.LIVEKIT_URL) {
    await owner.getByRole("button", { name: "Start", exact: true }).click()
    const callOf = (who: Page) => who.getByRole("region", { name: `Group call ${title}` })
    await expect(callOf(owner).getByText(/1 person/)).toBeVisible({ timeout: 30_000 })
    await guest.getByRole("button", { name: "Join with camera" }).click({
      timeout: 30_000,
    })
    await expect(callOf(owner).getByText(/2 people/)).toBeVisible({ timeout: 30_000 })
    const video = callOf(guest).getByLabel("Video of Nila Owner")
    await expect
      .poll(() => video.evaluate((one: HTMLVideoElement) => one.videoWidth), {
        timeout: 30_000,
      })
      .toBeGreaterThan(0)
    await picture(guest, "meeting-call")
    for (const who of [guest, owner])
      await callOf(who).getByRole("button", { name: "Leave the call" }).click()
    await expect(callOf(owner)).toBeHidden()
  }

  await more.click()
  await owner.getByRole("menuitem", { name: "Change meeting" }).click()
  await dialog.getByLabel("Time").fill("17:30")
  await dialog.getByRole("button", { name: "Save changes" }).click()
  await expect(owner.getByText(/5:30 pm to 6:00 pm/)).toBeVisible()
  await expect(guest.getByText(/5:30 pm to 6:00 pm/)).toBeVisible({ timeout: 30_000 })
  await more.click()
  await owner.getByRole("menuitem", { name: "Cancel meeting" }).click()
  await owner.getByRole("button", { name: "Cancel meeting" }).click()
  await expect(owner.getByText("This meeting was cancelled.")).toBeVisible()
  await owner.goto(`${home}/chat?tab=meetings`)
  await expect(
    owner.getByRole("link", { name: new RegExp(`${title}.*Cancelled`) })
  ).toBeVisible()
  await picture(owner, "meetings-list")

  await context.close()
  expect(problems.flat()).toEqual([])
})
