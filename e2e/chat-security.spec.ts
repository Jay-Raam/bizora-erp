import { expect, test, type Page } from "@playwright/test"
import { makeChatCompany } from "./chat-company"
import { checkPage } from "./helpers"

const picture = async (page: Page, name: string) => {
  if (process.env.PICTURES)
    await page.screenshot({
      path: `${process.env.PICTURES}/${test.info().project.name}-${name}.png`,
    })
}
const PIN = "48201736"
// So that a button that is missing is named, instead of the whole test running out of time.
test.use({ actionTimeout: 20_000 })
const messages = (page: Page) => page.getByRole("log", { name: "Messages" })

test("the chat opens at once, on a second device too, and a PIN is a choice", async ({
  page: owner,
  browser,
}) => {
  test.setTimeout(300_000)
  const { home, guest, context, problems } = await makeChatCompany(owner, browser)
  const openChatWith = async (who: Page, name: string) => {
    await who.goto(`${home}/chat`)
    await who.locator("a[href*='?with=']").filter({ hasText: name }).click()
  }
  const write = async (who: Page, text: string) => {
    await who.getByLabel(/^Message to/).fill(text)
    await who.getByRole("button", { name: "Send" }).click()
    await expect(messages(who).getByText(text)).toBeVisible()
  }
  await openChatWith(owner, "Guna Guest")
  await write(owner, "Stock is counted")
  await openChatWith(guest, "Nila Owner")
  await expect(messages(guest).getByText("Stock is counted")).toBeVisible()

  // The guest signs in on a phone: new messages at once, old ones after one tap here.
  const phone = await browser.newContext(test.info().project.use)
  await phone.addCookies(await context.cookies())
  const phonePage = await phone.newPage()
  await openChatWith(phonePage, "Nila Owner")
  await expect(
    messages(phonePage).getByText("Sent before you chatted on this device")
  ).toBeVisible()
  await write(owner, "New rate is 1,250")
  await expect(messages(phonePage).getByText("New rate is 1,250")).toBeVisible({
    timeout: 30_000,
  })
  await phonePage.goto(`${home}/chat`)
  await expect(phonePage.getByText("Your old messages are on your other")).toBeVisible()
  await checkPage(phonePage)
  await picture(phonePage, "second-device")
  await guest.goto(`${home}/chat`)
  await expect(guest.getByText("You opened the chat on")).toBeVisible()
  await picture(guest, "first-device")
  await guest.getByRole("button", { name: "Show them" }).click()
  await expect(guest.getByText("Your old messages are on both devices")).toBeVisible()
  await openChatWith(phonePage, "Nila Owner")
  await expect(messages(phonePage).getByText("Stock is counted")).toBeVisible({
    timeout: 45_000,
  })

  // Whoever wants a PIN sets one, and locks a chat.
  const security = async (who: Page) => {
    await who.getByRole("button", { name: "Chat settings" }).click()
    await who.getByRole("menuitem", { name: "Security" }).click()
  }
  await guest.goto(`${home}/chat`)
  await security(guest)
  const dialog = guest.getByRole("dialog")
  await expect(dialog.getByText("Your company can open chats")).toBeVisible()
  await checkPage(guest)
  await picture(guest, "security-without-pin")
  await dialog.getByLabel("New chat PIN").fill("12345678")
  await dialog.getByRole("button", { name: "Save PIN" }).click()
  await expect(dialog.getByText("too easy to guess")).toBeVisible()
  await dialog.getByLabel("New chat PIN").fill(PIN)
  await dialog.getByLabel("Repeat the PIN").fill(PIN)
  await dialog.getByRole("button", { name: "Save PIN" }).click()
  await expect(dialog.getByLabel("Lock the full chat")).toBeVisible()
  await checkPage(guest)
  await picture(guest, "security-with-pin")
  await openChatWith(guest, "Nila Owner")
  await guest.getByRole("button", { name: "More for this chat" }).click()
  await guest.getByRole("menuitem", { name: "Lock this chat" }).click()
  await expect(guest.getByText("Saved")).toBeVisible()
  await guest.goto(`${home}/chat`)
  const row = guest.locator("a[href*='?with=']").filter({ hasText: "Nila Owner" })
  await expect(row).toContainText("Locked")
  await expect(row).not.toContainText("1,250")
  await row.click()
  await expect(guest.getByText("Nila Owner is locked")).toBeVisible()
  await expect(messages(guest)).toHaveCount(0)
  await guest.getByLabel("Chat PIN").fill("48201737")
  await guest.getByRole("button", { name: "Open", exact: true }).click()
  await expect(guest.getByText("That is not your chat PIN")).toBeVisible()
  await checkPage(guest)
  await picture(guest, "locked-chat")
  await guest.getByLabel("Chat PIN").fill(PIN)
  await guest.getByRole("button", { name: "Open", exact: true }).click()
  await expect(messages(guest).getByText("Stock is counted")).toBeVisible()

  // The whole chat, and a PIN that was forgotten.
  await guest.goto(`${home}/chat`)
  await security(guest)
  await dialog.getByLabel("Lock the full chat").click()
  await expect(guest.getByText("Saved")).toBeVisible()
  await guest.reload()
  await expect(guest.getByText("Your chat is locked")).toBeVisible()
  await picture(guest, "locked")

  // A lost phone: the PIN alone brings the old messages to a new one.
  const another = await browser.newContext(test.info().project.use)
  await another.addCookies(await context.cookies())
  const newPhone = await another.newPage()
  await newPhone.goto(`${home}/chat`)
  await newPhone.getByLabel("Chat PIN").fill(PIN)
  await newPhone.getByRole("button", { name: "Open", exact: true }).click()
  await newPhone.getByRole("button", { name: "Use my PIN" }).click()
  await newPhone.getByRole("dialog").getByLabel("Chat PIN").fill(PIN)
  await newPhone.getByRole("button", { name: "Show my messages" }).click()
  await expect(newPhone.getByRole("dialog")).toBeHidden()
  await guest.getByRole("button", { name: "I forgot my PIN" }).click()
  await guest.getByRole("button", { name: "Remove the PIN" }).click()
  await expect(guest.getByRole("heading", { name: "Chat", exact: true })).toBeVisible()
  await openChatWith(newPhone, "Nila Owner")
  await expect(messages(newPhone).getByText("Stock is counted")).toBeVisible()

  // The owner opens a chat with a reason, and no phrase.
  await owner.goto(`${home}/chat/super-admin`)
  await owner.getByRole("button", { name: "Open", exact: true }).first().click()
  const reading = owner.getByRole("dialog")
  await reading.getByLabel("Why do you open this chat?").fill("Stock is disputed")
  await reading.getByRole("button", { name: "Open this chat" }).click()
  await expect(reading.getByText("New rate is 1,250")).toBeVisible()
  await checkPage(owner)

  await Promise.all([phone.close(), another.close(), context.close()])
  for (const list of problems) expect(list).toEqual([])
})
