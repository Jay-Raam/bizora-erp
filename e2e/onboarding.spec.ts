import { randomBytes } from "node:crypto"
import { expect, test } from "@playwright/test"
import {
  approve,
  checkPage,
  newEmail,
  PASSWORD,
  registerCompany,
  setUpAuthenticator,
  watchForProblems,
} from "./helpers"

test("a new company: request, approval, setup, checklist, and then work", async ({
  page,
  browser,
}) => {
  test.setTimeout(300_000)
  page.setDefaultTimeout(20_000)
  const problems = watchForProblems(page)
  const hex = randomBytes(4).toString("hex")
  const company = `Flow ${hex}`
  const email = newEmail("flow")

  async function signIn() {
    await page.goto("/login")
    await page.getByLabel("Email", { exact: true }).fill(email)
    await page.getByLabel("Password", { exact: true }).last().fill(PASSWORD)
    await page.getByRole("button", { name: "Sign in", exact: true }).click()
  }

  // Sent, and refused until somebody approves it.
  await registerCompany(page, { name: "Flow Owner", email, company })
  await checkPage(page)
  await signIn()
  await expect(page.getByText("waiting for approval")).toBeVisible()
  await approve(browser, company)

  await signIn()
  await page.waitForURL("**/organisations")
  await page.getByRole("link", { name: new RegExp(company) }).click()
  await page.waitForURL("**/security?needed=1")
  await setUpAuthenticator(page)
  await page.getByRole("link", { name: new RegExp(company) }).click()

  // The details, checked once and locked.
  await page.waitForURL("**/setup")
  await page.getByRole("button", { name: "Review" }).click()
  await expect(page.getByText("Enter the legal name.")).toBeVisible()
  await page.getByLabel("Legal name").fill(`${company} Private Limited`)
  await page.getByLabel("Type", { exact: true }).click()
  await page.getByRole("option", { name: "Private limited company" }).click()
  await page.getByLabel("Mobile", { exact: true }).fill("9000000000")
  await page.getByRole("button", { name: "Add contact" }).click()
  await page.getByLabel("Name", { exact: true }).fill("Ravi")
  await checkPage(page)
  await page.getByRole("button", { name: "Review" }).click()
  await expect(page.getByRole("heading", { name: "Check everything" })).toBeVisible()
  await checkPage(page)
  await page.getByRole("button", { name: "Confirm and lock" }).click()

  // The tour, then the steps.
  const tour = page.getByRole("dialog")
  await expect(tour).toBeVisible()
  // Colors measured while it still fades in would look too weak.
  await expect(tour).toHaveCSS("opacity", "1")
  await checkPage(page)
  for (let card = 0; card < 3; card++)
    await tour.getByRole("button", { name: "Next" }).click()
  await tour.getByRole("button", { name: "Start the checklist" }).click()
  await expect(page.getByText("0 of 8 steps completed")).toBeVisible()
  await checkPage(page)
  const home = page.url().replace(/\/$/, "")

  // A page of the business stays shut, also by its address.
  await page.goto(`${home}/sales/invoices`)
  await expect(page.getByRole("button", { name: "New invoice" })).toHaveCount(0)

  await page.goto(`${home}/settings/organisation?show=bank`)
  await page.getByLabel("Name of the account").fill(company)
  await page.getByRole("textbox", { name: "Bank", exact: true }).fill("State Bank")
  await page.getByLabel("Account number").fill("123456789012")
  await page.getByLabel("IFSC").fill("SBIN0000123")
  await page.getByRole("button", { name: /^Save/ }).click()
  await expect(page.getByText("Payment details saved")).toBeVisible()

  await page.goto(`${home}/settings/people`)
  await page.getByRole("button", { name: "Add department" }).click()
  await page.getByRole("dialog").getByLabel("Name").fill("Weaving")
  await page.getByRole("button", { name: "Save department" }).click()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await page.goto(`${home}/settings/organisation?show=fields`)
  await page.getByRole("button", { name: "Save changes" }).click()
  await expect(page.getByRole("button", { name: "Save changes" })).toBeDisabled()

  await page.goto(`${home}/settings/organisation?show=numbering`)
  await page.getByLabel("Invoice", { exact: true }).fill("INV")
  await page.getByLabel("Purchase order", { exact: true }).fill("PO")
  await page.getByLabel("Bill", { exact: true }).fill("BL")
  await checkPage(page)
  await page.getByRole("button", { name: "Save the prefixes of Head office" }).click()
  await expect(page.getByText("Prefixes of Head office saved")).toBeVisible()

  await page.goto(`${home}/settings/roles`)
  await page
    .getByRole("link", { name: /Viewer/ })
    .first()
    .click()
  await page.getByRole("link", { name: "Edit" }).click()
  await page.getByLabel("Description").fill("Looks, and changes nothing")
  await page.getByRole("button", { name: "Save changes" }).click()
  await expect(page.getByText("Looks, and changes nothing")).toBeVisible()

  await page.goto(`${home}/people/employees/new`)
  await page.getByLabel("Name", { exact: true }).fill("Selvi R")
  await page.getByLabel("Job title").fill("Weaver")
  await page.getByRole("button", { name: "Add employee" }).click()
  await page.waitForURL(/employees\/[0-9a-f-]{36}/)

  await page.goto(`${home}/settings/approval-rules`)
  await page.getByRole("button", { name: "Add rule" }).first().click()
  await page.getByLabel("Name").fill("Every journal")
  await page.getByRole("button", { name: "Add rule" }).last().click()
  await expect(page.getByText("Every journal").first()).toBeVisible()

  await page.goto(home)
  await expect(page.getByText("8 of 8 steps completed")).toBeVisible()
  await checkPage(page)
  await page.getByRole("button", { name: "I have completed all steps" }).click()
  await expect(page.getByText("8 of 8 steps completed")).toHaveCount(0)

  // Now the whole app is there, and numbers begin with the prefix.
  await page.goto(`${home}/sales/invoices`)
  await expect(page.getByRole("link", { name: "New invoice" })).toBeVisible()
  expect(problems).toEqual([])
})
