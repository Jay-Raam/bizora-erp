import { readFileSync } from "node:fs"
import { expect, test, type Page } from "@playwright/test"
import { addMonths, formatMonth, startOfMonth, todayInIndia } from "../src/shared/dates"
import {
  checkPage,
  newEmail,
  becomeOwner,
  setUpAuthenticator,
  signIn,
  watchForProblems,
} from "./helpers"

const LAST_MONTH = formatMonth(addMonths(startOfMonth(todayInIndia()), -1).slice(0, 7))

async function picture(page: Page, name: string, fullPage = false) {
  if (!process.env.PICTURES) return
  const path = `${process.env.PICTURES}/${test.info().project.name}-${name}.png`
  await page.screenshot({ path, fullPage })
}

async function isLoaded(page: Page) {
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0)
  await expect(page.getByText("This could not be loaded")).toBeHidden()
}

test("every payroll screen opens and fits", async ({ page }) => {
  const problems = watchForProblems(page)
  page.setDefaultTimeout(20_000)
  const base = "/o/meenakshi-textiles/b/all"
  await signIn(page, "meena@example.com")
  await page.goto(`${base}/people/payroll`)
  await isLoaded(page)
  await checkPage(page)
  await picture(page, "payroll")
  await page
    .getByRole("link", { name: /Finished/ })
    .last()
    .click()
  await isLoaded(page)
  await expect(page.getByText("To the government")).toBeVisible()
  await checkPage(page)
  await picture(page, "pay-run", true)
  await page
    .getByRole("link", { name: "Divya Krishnan" })
    .filter({ visible: true })
    .click()
  await expect(page.getByText("What the company pays on top")).toBeVisible()
  await checkPage(page)
  await picture(page, "payslip", true)
  await page.emulateMedia({ media: "print" })
  await expect(page.getByRole("heading", { name: "Payslip", exact: true })).toBeVisible()
  await picture(page, "payslip-printed")
  await page.emulateMedia({ media: null })

  await page.getByRole("link", { name: "Open employee" }).click()
  await expect(page.getByText("in a full month, since")).toBeVisible()
  await checkPage(page)
  await picture(page, "person-pay", true)
  for (const [button, name] of [
    ["Change salary", "salary-form"],
    ["Give loan", "loan-form"],
  ]) {
    await page.getByRole("button", { name: button }).click()
    await expect(page.getByRole("dialog")).toBeVisible()
    await checkPage(page)
    await picture(page, name)
    await page.keyboard.press("Escape")
  }
  await page.getByRole("button", { name: "Change", exact: true }).nth(1).click()
  await expect(page.getByLabel("Account number")).toHaveValue("")
  await picture(page, "details-form")
  await page.keyboard.press("Escape")

  await page.goto(`${base}/settings/payroll`)
  await isLoaded(page)
  await checkPage(page)
  await picture(page, "payroll-settings", true)
  for (const [index, name] of ["esi", "pf"].entries()) {
    await page.getByRole("button", { name: "Change", exact: true }).nth(index).click()
    await expect(page.getByRole("dialog")).toBeVisible()
    await checkPage(page)
    await picture(page, `rates-${name}`)
    await page.keyboard.press("Escape")
  }
  for (const report of [
    "payrollRegister",
    "payrollCost",
    "pfReport",
    "esiReport",
    "professionalTaxReport",
    "salaryTaxReport",
  ]) {
    await page.goto(`${base}/reports/${report}`)
    await isLoaded(page)
    await checkPage(page)
    if (report === "payrollRegister") await picture(page, "register")
  }
  expect(problems).toEqual([])
})

test("an employee reads the own payslip and nothing else", async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, "divya@example.com")
  await page.goto("/o/meenakshi-textiles/b/chennai/people/me")
  await isLoaded(page)
  await expect(page.getByText("My payslips")).toBeVisible()
  await picture(page, "my-work-pay", true)
  await page
    .getByRole("link", { name: /Earned ₹/ })
    .first()
    .click()
  await expect(page.getByRole("heading", { name: /^Divya Krishnan/ })).toBeVisible()
  await expect(page.getByRole("link", { name: "Open employee" })).toHaveCount(0)
  await checkPage(page)
  for (const [path, text] of [
    ["people/payroll", "Your role does not show payroll"],
    ["settings/payroll", "Your role does not show payroll settings"],
  ]) {
    await page.goto(`/o/meenakshi-textiles/b/chennai/${path}`)
    await expect(page.getByText(text)).toBeVisible()
  }
  expect(problems).toEqual([])
})

test("a first payroll, from the settings to the payment", async ({ page, browser }) => {
  test.setTimeout(240_000)
  page.setDefaultTimeout(20_000)
  const problems = watchForProblems(page)
  await becomeOwner(page, browser, "Pavai Owner", newEmail("payer"))
  await page.getByRole("link", { name: "New organisation" }).click()
  await page.getByLabel("Name", { exact: true }).fill("Pavai Mills")
  await page.getByLabel("Branch name").fill("Salem")
  await page.getByLabel("Code", { exact: true }).fill("SLM")
  await page.getByLabel("State", { exact: true }).click()
  await page.getByRole("option", { name: "Tamil Nadu" }).click()
  await page.getByRole("button", { name: "Create organisation" }).click()
  await page.waitForURL("**/security?needed=1")
  await setUpAuthenticator(page)
  await page.getByRole("link", { name: /Pavai Mills/ }).click()
  await page.waitForURL("**/o/pavai-mills*/b/salem")
  const home = page.url()

  await page.goto(`${home}/people/employees/new`)
  await page.getByLabel("Name", { exact: true }).fill("Kumar R")
  await page.getByLabel("Job title").fill("Weaver")
  await page.getByLabel("First day").fill("2024-01-01")
  await page.getByLabel("Probation until").fill("")
  await page.getByRole("button", { name: "Add employee" }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Kumar R" })).toBeVisible()
  await page.getByRole("tab", { name: "Pay" }).click()
  await page.getByRole("button", { name: "Change salary" }).click()
  await page.getByLabel("Together in a month").fill("30000")
  await page.getByRole("button", { name: "Split it" }).click()
  await expect(page.getByLabel("Basic")).toHaveValue("15000.00")
  await expect(page.getByLabel("Special allowance")).toHaveValue("9000.00")
  await page.getByRole("button", { name: "Save salary" }).click()
  await expect(page.getByText("in a full month, since")).toBeVisible()
  const details = page.getByRole("dialog")
  await page.getByRole("button", { name: "Change", exact: true }).nth(1).click()
  await details.getByLabel("PAN", { exact: true }).fill("ABC")
  await details.getByRole("button", { name: "Save details" }).click()
  await expect(details.getByText("A PAN looks like ABCDE1234F.")).toBeVisible()
  await details.getByLabel("PAN", { exact: true }).fill("AAAPA0001A")
  await details.getByLabel("Account number").fill("999000000001")
  await details.getByLabel("IFSC").fill("TEST0000001")
  await details.getByLabel("UAN for PF").fill("999999999001")
  await details.getByRole("button", { name: "Save details" }).click()
  await expect(page.getByText("•••• 0001")).toBeVisible()

  // The payroll page says what has to come first.
  await page.goto(`${home}/people/payroll`)
  await expect(page.getByText("Fill in the payroll settings first")).toBeVisible()
  await page.getByRole("link", { name: "Open settings" }).click()
  await page.getByRole("button", { name: "Add place" }).click()
  const rates = page.getByRole("dialog")
  await rates.getByLabel("Place").fill("Tamil Nadu, Salem")
  await rates.getByLabel("Counted on the pay of").click()
  await page.getByRole("option", { name: "Each month" }).click()
  await rates.getByLabel("Steps, step 1, Pay above").fill("20000")
  await rates.getByLabel("Steps, step 1, Tax").fill("abc")
  await rates.getByRole("button", { name: "Save rates" }).click()
  await expect(rates.getByText('Check "Steps, Tax"')).toBeVisible()
  await rates.getByLabel("Steps, step 1, Tax").fill("120")
  await rates.getByLabel("First day").fill("2024-04-01")
  await rates.getByRole("button", { name: "Save rates" }).click()
  await expect(rates).toBeHidden()
  await page.getByLabel("Salem", { exact: true }).click()
  await page.getByRole("option", { name: "Tamil Nadu, Salem" }).click()
  await page.getByLabel("Registered for PF").click()
  await page.getByRole("button", { name: "Save settings" }).click()
  await expect(page.getByText("Payroll settings saved")).toBeVisible()
  await page.goto(`${home}/people/payroll`)
  await expect(
    page.getByText(`The attendance of ${LAST_MONTH} is still open`)
  ).toBeVisible()
  await page.getByRole("link", { name: "Open attendance" }).click()
  await page.getByLabel("Month").click()
  await page.getByRole("option").nth(1).click()
  await page.getByRole("button", { name: "Close month" }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Close month" }).click()
  await expect(page.getByText("This month is closed")).toBeVisible()

  await page.goto(`${home}/people/payroll`)
  await page.getByRole("button", { name: "Calculate payroll" }).click()
  // Wages are 24,000 of 30,000, so PF is 2,880. Professional tax is 120.
  await expect(page.getByText("₹27,000.00").first()).toBeVisible()
  await expect(page.getByText("Draft")).toBeVisible()
  await page.getByRole("button", { name: "Finish payroll" }).click()
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Finish payroll" })
    .click()
  await expect(page.getByText("Finished", { exact: true })).toBeVisible()
  const waiting = page.waitForEvent("download")
  await page.getByRole("button", { name: "Files" }).click()
  await page.getByRole("menuitem", { name: "For the PF portal" }).click()
  const file = readFileSync((await (await waiting).path())!, "utf8")
  expect(file).toContain(
    "999999999001#~#KUMAR R#~#30000#~#24000#~#24000#~#24000#~#2880#~#1999#~#881#~#0#~#0"
  )
  await page.getByRole("button", { name: "Record payment" }).click()
  await page.getByRole("button", { name: "Record ₹27,000.00" }).click()
  await expect(page.getByText("Paid out", { exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "Record payment" })).toHaveCount(0)
  await checkPage(page)

  // The books say the same: nothing is owed to people, and PF is owed to the government.
  await page.goto(`${home}/accounting/trial-balance`)
  await expect(
    page.getByText("PF and ESI payable").filter({ visible: true })
  ).toBeVisible()
  await expect(page.getByText("Salaries payable").filter({ visible: true })).toHaveCount(
    0
  )
  expect(problems).toEqual([])
})
