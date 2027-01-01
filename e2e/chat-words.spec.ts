import { expect, test, type Page } from "@playwright/test"
import { makeChatCompany } from "./chat-company"
import { checkPage } from "./helpers"

const picture = async (page: Page, name: string) => {
  if (process.env.PICTURES)
    await page.screenshot({
      path: `${process.env.PICTURES}/${test.info().project.name}-${name}.png`,
    })
}
test.use({ actionTimeout: 20_000 })

test("unwanted words are not sent, a message is reported, and its author is stopped", async ({
  page: owner,
  browser,
}) => {
  test.setTimeout(240_000)
  const { home, guest, context, problems } = await makeChatCompany(owner, browser)
  await owner.goto(`${home}/settings/chat`)
  await expect(owner.getByText("Nothing was reported")).toBeVisible()
  await owner.getByLabel("Your own words").first().fill("x")
  await owner.getByRole("button", { name: "Add", exact: true }).click()
  await expect(owner.getByText('"x" cannot be used')).toBeVisible()
  await owner.getByLabel("Your own words").first().fill("Lazy, stupid*")
  await owner.getByRole("button", { name: "Add", exact: true }).click()
  await expect(owner.getByRole("button", { name: "Take stupid* off" })).toBeVisible()
  await checkPage(owner)
  await picture(owner, "chat-rules")

  const openChatWith = async (who: Page, name: string) => {
    await who.goto(`${home}/chat`)
    await who.locator("a[href*='?with=']").filter({ hasText: name }).click()
  }
  const messages = (who: Page) => who.getByRole("log", { name: "Messages" })
  await openChatWith(guest, "Nila Owner")
  const box = guest.getByLabel(/^Message to/)
  for (const text of ["You are l.a.z.y today", "So stuuupid", "otha"]) {
    await box.fill(text)
    await guest.getByRole("button", { name: "Send" }).click()
    await expect(guest.getByText(/is not allowed here/)).toBeVisible()
    // It stays, so that it can be written in another way.
    await expect(box).toHaveValue(text)
  }
  await checkPage(guest)
  await picture(guest, "word-not-allowed")
  await box.fill("You are useless")
  await expect(guest.getByText(/is not allowed here/)).toBeHidden()
  await guest.getByRole("button", { name: "Send" }).click()
  await expect(messages(guest).getByText("You are useless")).toBeVisible()

  // Put on the list later, it is hidden where it was sent already.
  await openChatWith(owner, "Guna Guest")
  await expect(messages(owner).getByText("You are useless")).toBeVisible()
  await owner.goto(`${home}/settings/chat`)
  await owner.getByLabel("Your own words").first().fill("useless")
  await owner.getByRole("button", { name: "Add", exact: true }).click()
  await expect(owner.getByRole("button", { name: "Take useless off" })).toBeVisible()
  await openChatWith(owner, "Guna Guest")
  await expect(messages(owner).getByText("You are ***")).toBeVisible()

  await openChatWith(guest, "Nila Owner")
  await owner.getByLabel(/^Message to/).fill("I will cut your pay")
  await owner.getByRole("button", { name: "Send" }).click()
  const theirs = messages(guest).getByText("I will cut your pay")
  await expect(theirs).toBeVisible({ timeout: 30_000 })
  await theirs.hover()
  await guest
    .getByRole("button", { name: /^More for the message/ })
    .last()
    .click()
  await guest.getByRole("menuitem", { name: "Report message" }).click()
  await checkPage(guest)
  await picture(guest, "report-message")
  await guest.getByRole("button", { name: "Insult or threat" }).click()
  await expect(guest.getByText("Reported. Thank you.")).toBeVisible()

  await owner.goto(`${home}/settings/chat`)
  await expect(owner.getByText("I will cut your pay")).toBeVisible()
  await expect(owner.getByText(/Reported by Guna Guest/)).toBeVisible()
  await checkPage(owner)
  await picture(owner, "reported")
  await owner.getByRole("button", { name: "Done" }).click()
  await expect(owner.getByText("Nothing was reported")).toBeVisible()

  // The owner reports the guest, and stops them for a day.
  await openChatWith(owner, "Guna Guest")
  await messages(owner).getByText("You are ***").hover()
  await owner
    .getByRole("button", { name: /^More for the message/ })
    .first()
    .click()
  await owner.getByRole("menuitem", { name: "Report message" }).click()
  await owner.getByRole("button", { name: "Bad words" }).click()
  await expect(owner.getByText("Reported. Thank you.")).toBeVisible()
  await owner.goto(`${home}/settings/chat`)
  // Here the owner sees what was really written.
  await expect(owner.getByText("You are useless")).toBeVisible()
  await owner.getByRole("button", { name: "Stop writing" }).click()
  await owner.getByRole("menuitem", { name: "For 1 day" }).click()
  await expect(owner.getByText("May only read now")).toBeVisible()
  await openChatWith(guest, "Nila Owner")
  await expect(guest.getByText(/You can only read until/)).toBeVisible()
  await expect(guest.getByLabel(/^Message to/)).toHaveCount(0)
  await checkPage(guest)
  await picture(guest, "stopped")
  await owner.getByRole("button", { name: "Let write again" }).click()
  await expect(owner.getByText("May only read now")).toBeHidden()
  await guest.reload()
  await expect(guest.getByLabel(/^Message to/)).toBeVisible()
  // Nobody else has this page.
  await guest.goto(`${home}/settings/chat`)
  await expect(guest.getByText("Nothing was reported")).toHaveCount(0)

  await context.close()
  for (const list of problems) expect(list).toEqual([])
})
