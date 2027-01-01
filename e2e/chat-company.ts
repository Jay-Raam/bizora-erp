import { randomBytes } from "node:crypto"
import { expect, test, type Browser, type Page } from "@playwright/test"
import {
  becomeOwner,
  newEmail,
  register,
  setUpAuthenticator,
  watchForProblems,
} from "./helpers"

/** A new company with its owner and one more person, both ready to chat. */
export async function makeChatCompany(owner: Page, browser: Browser) {
  await becomeOwner(owner, browser, "Nila Owner", newEmail("owner"))
  const company = `Chat ${randomBytes(4).toString("hex")}`
  await owner.getByRole("link", { name: "New organisation" }).click()
  await owner.getByLabel("Name", { exact: true }).fill(company)
  await owner.getByLabel("Branch name").fill("Salem")
  await owner.getByLabel("Code", { exact: true }).fill("SLM")
  await owner.getByLabel("State", { exact: true }).click()
  await owner.getByRole("option", { name: "Tamil Nadu" }).click()
  await owner.getByRole("button", { name: "Create organisation" }).click()
  await owner.waitForURL("**/security?needed=1")
  await setUpAuthenticator(owner)
  await owner.getByRole("link", { name: new RegExp(company) }).click()
  await owner.waitForURL("**/b/salem")
  const home = owner.url()

  await owner.goto(`${home}/chat`)
  await owner.getByRole("button", { name: "Show my secret phrase" }).click()
  const phrase = await owner.getByTestId("phrase").innerText()
  await owner.getByLabel("Type the phrase").fill(phrase)
  await owner.getByRole("button", { name: "Save the key" }).click()
  const choosePin = async (who: Page) => {
    await who.getByLabel("New chat PIN").fill("48201736")
    await who.getByLabel("Repeat the PIN").fill("48201736")
    await who.getByRole("button", { name: "Start chatting" }).click()
    await expect(who.getByRole("heading", { name: "Chat", exact: true })).toBeVisible()
  }
  await choosePin(owner)

  const email = newEmail("guest")
  await owner.goto(`${home}/settings/team`)
  await owner.getByRole("button", { name: "Invite person" }).click()
  const dialog = owner.getByRole("dialog")
  await dialog.getByLabel("Email").fill(email)
  await dialog.getByLabel("Role").click()
  await owner.getByRole("option", { name: "Viewer" }).click()
  await dialog.getByRole("button", { name: "Send invite" }).click()
  await expect(dialog).toBeHidden()
  const context = await browser.newContext(test.info().project.use)
  const guest = await context.newPage()
  const problems = [watchForProblems(owner), watchForProblems(guest)]
  await register(guest, "Guna Guest", email)
  await guest.getByRole("button", { name: "Join" }).click()
  await guest.waitForURL("**/organisations/chat-*")
  await guest.goto(`${home}/chat`)
  await choosePin(guest)
  return { home, guest, context, problems }
}
