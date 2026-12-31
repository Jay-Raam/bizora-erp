import { expect, test, type Page } from "@playwright/test"
import { checkPage } from "./helpers"

const picture = async (page: Page, name: string) => {
  if (process.env.PICTURES)
    await page.screenshot({
      path: `${process.env.PICTURES}/${test.info().project.name}-${name}.png`,
    })
}

/** The owner announces something and shows their day. Somebody of the team reads and answers. */
export async function tryCommunity(owner: Page, guest: Page, home: string) {
  const messages = (who: Page) => who.getByRole("log", { name: "Messages" })
  const openTab = async (who: Page, name: RegExp) => {
    await who.goto(`${home}/chat`)
    await who.getByRole("tab", { name }).click()
  }

  await openTab(guest, /^Community/)
  await expect(guest.getByText("The owner of your company switches it on")).toBeVisible()
  await openTab(owner, /^Community/)
  await checkPage(owner)
  await owner.getByRole("button", { name: "Switch community on" }).click()
  await owner.getByRole("link", { name: /Announcements/ }).click()
  await owner.getByLabel("Message to Announcements").fill("Office closed on Pongal")
  await owner.getByLabel("Message to Announcements").press("Enter")
  await expect(messages(owner).getByText("Office closed on Pongal")).toBeVisible()
  await openTab(guest, /^Community.*new/)
  await guest.getByRole("link", { name: /Announcements/ }).click()
  await expect(messages(guest).getByText("Office closed on Pongal")).toBeVisible()
  await expect(guest.getByText("Only chosen people write here")).toBeVisible()
  await messages(guest).getByText("Office closed on Pongal").hover()
  await guest
    .getByRole("button", { name: /^More for the message/ })
    .last()
    .click()
  await expect(guest.getByRole("menuitem", { name: "Reply" })).toHaveCount(0)
  await guest.getByRole("menuitem", { name: "Heart" }).click()
  await expect(
    messages(owner).getByRole("button", { name: "Heart: Guna Guest" })
  ).toBeVisible()
  await checkPage(guest)
  await picture(guest, "community")

  await openTab(owner, /^Status/)
  await owner.getByRole("button", { name: "Add to my status" }).click()
  const dialog = owner.getByRole("dialog")
  await dialog.getByRole("button", { name: "Show it to the team" }).click()
  await expect(dialog.getByText("Write something or choose a photo")).toBeVisible()
  await dialog.getByLabel("What are you up to?").fill("At the Diwali expo in Salem")
  await checkPage(owner)
  await dialog.getByRole("button", { name: "Show it to the team" }).click()
  await expect(dialog).toBeHidden()
  await openTab(guest, /^Status.*new/)
  await guest.getByRole("link", { name: /Nila Owner.*1 new/ }).click()
  await expect(guest.getByText("At the Diwali expo in Salem")).toBeVisible()
  await checkPage(guest)
  await picture(guest, "status")
  await guest.getByLabel("Reply to Nila Owner").fill("Enjoy the expo")
  await guest.getByRole("button", { name: "Send reply" }).click()
  await expect(guest.getByText("Sent to Nila Owner")).toBeVisible()

  await openTab(owner, /^Status/)
  await owner.getByRole("link", { name: "See it" }).click()
  await expect(owner.getByText("Seen by Guna Guest")).toBeVisible()
  await openTab(guest, /^Status/)
  await guest.getByRole("button", { name: "Tell the team if you are free" }).click()
  await guest.getByRole("menuitem", { name: "In a meeting for 1 hour" }).click()
  await expect(guest.getByRole("button", { name: /^In a meeting until/ })).toBeVisible()
  await owner.goto(`${home}/chat`)
  await owner.locator("a[href*='?with=']").filter({ hasText: "Guna Guest" }).click()
  await expect(messages(owner).getByText("Enjoy the expo")).toBeVisible()
  await expect(messages(owner).getByText("Nila Owner, status")).toBeVisible()
  await expect(owner.getByText(/^In a meeting until/)).toBeVisible()
  await checkPage(owner)
}
