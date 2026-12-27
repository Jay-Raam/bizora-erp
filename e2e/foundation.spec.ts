import { expect, test, type Page } from "@playwright/test"
import {
  checkPage,
  PASSWORD,
  newEmail,
  readCode,
  becomeOwner,
  register,
  setUpAuthenticator,
  signIn,
} from "./helpers"

const problems: string[] = []

/** Blocked scripts, crashes and hydration errors all appear in the browser console. */
function watch(page: Page) {
  page.on("pageerror", (error) => problems.push(error.message))
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("_next/hmr"))
      problems.push(message.text())
  })
}
test.beforeEach(({ page }) => {
  problems.length = 0
  watch(page)
})
test.afterEach(() => expect(problems).toEqual([]))

async function chooseState(page: Page, state: string) {
  await page.getByLabel("State", { exact: true }).click()
  await page.getByRole("option", { name: state }).click()
}

test("a new company: register, create, protect, invite, and see it in history", async ({
  page,
  browser,
}) => {
  const owner = newEmail("owner")
  await becomeOwner(page, browser, "Nila Owner", owner)

  // A GSTIN with a typing mistake is caught before anything is saved.
  await page.getByRole("link", { name: "New organisation" }).click()
  await page.getByLabel("Name", { exact: true }).fill("Nila Crafts")
  await page.getByLabel("Branch name").fill("Salem")
  await page.getByLabel("Code", { exact: true }).fill("SLM")
  await chooseState(page, "Tamil Nadu")
  await page.getByLabel("GSTIN").fill("33AAAAA0000A1Z0")
  await page.getByRole("button", { name: "Create organisation" }).click()
  await expect(page.getByText("This GSTIN has a typing mistake")).toBeVisible()
  await page.getByLabel("GSTIN").fill("")
  await page.getByRole("button", { name: "Create organisation" }).click()

  // An owner has to add an authenticator app before going in.
  await page.waitForURL("**/security?needed=1")
  await checkPage(page)
  await setUpAuthenticator(page)
  await page.getByRole("link", { name: /Nila Crafts/ }).click()
  await page.waitForURL("**/o/nila-crafts*/b/salem")
  const home = page.url()

  await page.goto(`${home}/settings/organisation`)
  await checkPage(page)
  await page.getByRole("link", { name: "Edit" }).click()
  await page.getByLabel("Legal name", { exact: true }).fill("Nila Crafts Private Limited")
  await page.getByLabel("PAN", { exact: true }).fill("abcde1234f")
  await checkPage(page)
  await page.getByRole("button", { name: "Save changes" }).click()
  await expect(page.getByText("Nila Crafts Private Limited")).toBeVisible()
  await expect(page.getByText("ABCDE1234F")).toBeVisible()

  await page.getByRole("tab", { name: "Branches" }).click()
  await page.getByRole("button", { name: "Add branch" }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("Branch name").fill("Erode")
  await dialog.getByLabel("Code", { exact: true }).fill("ERD")
  await chooseState(page, "Tamil Nadu")
  await dialog.getByRole("button", { name: "Add branch" }).click()
  await expect(page.getByText("ERD, Tamil Nadu, no GSTIN")).toBeVisible()
  await checkPage(page)

  await page.getByRole("tab", { name: "Units" }).click()
  await page.getByRole("button", { name: "Add unit" }).click()
  await dialog.getByLabel("Name", { exact: true }).fill("Weaving hall")
  await dialog.getByLabel("Branch").click()
  await page.getByRole("option", { name: "Erode" }).click()
  await checkPage(page)
  await dialog.getByRole("button", { name: "Save" }).click()
  await expect(page.getByText("Weaving hall")).toBeVisible()
  await checkPage(page)

  await page.getByRole("tab", { name: "Menus" }).click()
  const reports = page.getByRole("switch", { name: "Other, Reports, in Salem" })
  await reports.click()
  await expect(reports).not.toBeChecked()
  await checkPage(page)

  await page.getByRole("tab", { name: "Employee fields" }).click()
  await page.getByLabel("Mother's name").check()
  await page.getByRole("button", { name: "Save changes" }).click()
  await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled()
  await checkPage(page)

  await page.goto(`${home}/people/employees/new`)
  await page.getByLabel("Name", { exact: true }).fill("Selvi R")
  await page.getByLabel("Job title").fill("Weaver")
  await page.getByRole("button", { name: "Add employee" }).click()
  await page.getByRole("button", { name: "Fill in" }).click()
  await dialog.getByLabel("Mother's name").fill("Kamala")
  await checkPage(page)
  await dialog.getByRole("button", { name: "Save changes" }).click()
  await expect(page.getByText("Kamala")).toBeVisible()

  await page.goto(`${home}/settings/team`)
  const guest = newEmail("guest")
  await page.getByRole("button", { name: "Invite person" }).click()
  await dialog.getByLabel("Email").fill(guest)
  await dialog.getByLabel("Role").click()
  await page.getByRole("option", { name: "Viewer" }).click()
  await dialog.getByRole("button", { name: "Send invite" }).click()
  await expect(page.getByText(guest)).toBeVisible()
  await checkPage(page)

  // The guest registers, finds the invite, and sees only what a viewer may see.
  const guestContext = await browser.newContext()
  const guestPage = await guestContext.newPage()
  watch(guestPage)
  await register(guestPage, "Guna Guest", guest)
  await guestPage.getByRole("button", { name: "Join" }).click()
  await guestPage.waitForURL("**/organisations/nila-crafts*")
  await guestPage.getByRole("link", { name: /Salem/ }).click()
  await guestPage.waitForURL("**/b/salem")
  await expect(guestPage.getByRole("heading", { level: 1 })).toBeVisible()
  await guestPage.goto(`${home}/settings/history`)
  await expect(guestPage.getByText("Your role does not show the history")).toBeVisible()
  expect((await guestPage.goto(home.replace("salem", "erode")))?.status()).toBe(404)
  expect((await guestPage.goto("/o/meenakshi-textiles/b/chennai"))?.status()).toBe(404)
  // The browser reports the two pages that were rightly refused.
  problems.splice(
    0,
    problems.length,
    ...problems.filter((problem) => !problem.includes("404"))
  )
  await guestContext.close()

  await page.goto(`${home}/settings/history`)
  await expect(
    page.getByText("Joined the organisation: Guna Guest").filter({ visible: true })
  ).toBeVisible()
  await expect(
    page.getByText(`Invited a person: ${guest}`).filter({ visible: true })
  ).toBeVisible()
  await page.getByRole("button", { name: "Check for tampering" }).click()
  await expect(page.getByText("The history is intact")).toBeVisible()
  await checkPage(page)

  await page.goto(`${home}/settings/roles`)
  await checkPage(page)
  await page.getByRole("link", { name: "New role" }).click()
  await page.getByLabel("Name", { exact: true }).fill("Shop desk")
  await page.getByRole("radio", { name: /^Sales/ }).click()
  await page.getByRole("checkbox", { name: "Write and issue quotes" }).click()
  // Whoever writes quotes has to see them.
  await expect(page.getByRole("checkbox", { name: "See quotes" })).toBeChecked()
  await page.getByLabel("Search pages and rights").fill("journals")
  await expect(page.getByRole("checkbox", { name: "See journals" })).toBeVisible()
  await expect(page.getByRole("checkbox", { name: "See quotes" })).toBeHidden()
  await page.getByLabel("Search pages and rights").fill("")
  await page.getByLabel("First page").click()
  await page.getByRole("option", { name: "Sales, Quotes" }).click()
  await checkPage(page)
  await page.getByRole("button", { name: "Create role" }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Shop desk" })).toBeVisible()
  await expect(page.getByText("Write and issue quotes: yes")).toBeAttached()
  await checkPage(page)
  await page.getByRole("switch", { name: "Shop desk is on" }).click()
  await expect(page.getByRole("switch", { name: "Shop desk is on" })).not.toBeChecked()
  await checkPage(page)
})

test("sign out, then sign in with an email code", async ({ page }) => {
  // Its own account each time, because codes can be asked for only once a minute.
  const email = newEmail("codes")
  await register(page, "Codes Person", email)
  await page.getByRole("button", { name: "Sign out" }).click()
  await page.waitForURL("**/login")
  await page.goto("/organisations")
  // The sign-in page remembers what was asked for.
  await page.waitForURL("**/login?next=%2Forganisations")

  await page.getByLabel("Email", { exact: true }).fill(email)
  await page.getByRole("button", { name: "Email me a sign-in code" }).click()
  await page.getByLabel("6-digit code").fill("000000")
  await expect(page.getByText("That code is wrong or has expired")).toBeVisible()
  await expect(page.getByLabel("6-digit code")).toBeFocused()
  await page.getByLabel("6-digit code").fill(await readCode(email))
  await page.waitForURL("**/organisations")
})

test("roles change what the sample user sees", async ({ page }) => {
  await signIn(page, "priya@example.com")

  const invoices = (branch: string) => `/o/meenakshi-textiles/b/${branch}/sales/invoices`
  await page.goto(invoices("chennai"))
  await expect(page.getByRole("link", { name: "New invoice" })).toBeVisible()
  await page.goto(invoices("madurai"))
  await expect(page.getByRole("heading", { name: "Invoices" })).toBeVisible()
  await expect(page.getByRole("link", { name: "New invoice" })).toBeHidden()

  for (const screen of [
    "",
    "/approvals",
    "/sales/invoices",
    "/sales/invoices/new",
    "/people/employees",
    "/settings/team",
  ]) {
    await page.goto(`/o/meenakshi-textiles/b/all${screen}`)
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
    await checkPage(page)
  }
})

test("comes back to the page asked for, and a list keeps its search", async ({
  page,
}) => {
  await page.goto("/o/meenakshi-textiles/b/chennai/stock/items")
  await page.waitForURL("**/login?next=*")
  await page.getByLabel("Email", { exact: true }).fill("priya@example.com")
  await page.getByLabel("Password", { exact: true }).last().fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await page.waitForURL("**/b/chennai/stock/items")

  const search = page.getByLabel("Search items")
  await search.fill("saree")
  await page.reload()
  await expect(search).toHaveValue("saree")
  // Opening the app again leads back to where the work was.
  await page.goto("/")
  await page.waitForURL("**/b/chennai/stock/items")
  await expect(search).toHaveValue("saree")
})

test("signing in fits a laptop screen without scrolling", async ({ page, isMobile }) => {
  test.skip(isMobile, "A phone is meant to scroll.")
  await page.setViewportSize({ width: 1366, height: 640 })
  for (const path of ["/login", "/forgot-password", "/register?invited=1"]) {
    await page.goto(path)
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
    const extra = await page.evaluate(
      () => document.documentElement.scrollHeight - window.innerHeight
    )
    expect(extra, `${path} scrolls`).toBeLessThanOrEqual(0)
  }
})
