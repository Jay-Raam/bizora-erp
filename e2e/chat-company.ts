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
  // Nobody is asked for anything.
  const opens = (who: Page) =>
    expect(who.getByRole("heading", { name: "Chat", exact: true })).toBeVisible()
  await opens(owner)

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
  await opens(guest)
  return { home, guest, context, problems }
}
