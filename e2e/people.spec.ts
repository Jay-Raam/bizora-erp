import { expect, test, type Page } from "@playwright/test"
import { addDays, addMonths, startOfMonth, todayInIndia } from "../src/shared/dates"
import { checkPage, newEmail, register, signIn, watchForProblems } from "./helpers"

const CHENNAI = "/o/meenakshi-textiles/b/chennai"

const BASE = "/o/meenakshi-textiles/b"
const TODAY = todayInIndia()

async function picture(page: Page, name: string, fullPage = false) {
  if (!process.env.PICTURES) return
  const path = `${process.env.PICTURES}/${test.info().project.name}-${name}.png`
  await page.screenshot({ path, fullPage })
}

async function choose(page: Page, label: string, option: string | RegExp) {
  await page.getByLabel(label, { exact: true }).click()
  await page.getByRole("option", { name: option }).first().click()
}

async function isLoaded(page: Page) {
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0)
  await expect(page.getByText("This could not be loaded")).toBeHidden()
}

test("every people screen opens and fits", async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  for (const [path, name] of [
    ["people/employees", "employees"],
    ["people/employees/new", "new-employee"],
    ["people/attendance", "attendance"],
    ["people/leave", "leave"],
    ["people/leave/new", "new-leave"],
    ["people/me", "not-an-employee"],
    ["settings/people", "people-settings"],
    ["reports/headcount", "headcount"],
    ["reports/joinersAndLeavers", "joiners"],
    ["reports/attendanceSummary", "attendance-summary"],
    ["reports/leaveBalances", "leave-balances"],
  ]) {
    await page.goto(`${BASE}/all/${path}`)
    await isLoaded(page)
    await checkPage(page)
    await picture(page, name, name === "people-settings")
  }

  await page.goto(`${BASE}/all/people/employees`)
  await page
    .getByRole("link", { name: "Divya Krishnan" })
    .filter({ visible: true })
    .click()
  await isLoaded(page)
  await expect(page.getByText("Private details")).toBeVisible()
  await checkPage(page)
  await picture(page, "profile")
  await page.getByRole("tab", { name: "Attendance" }).click()
  await choose(page, "Month", /./)
  await page.getByLabel("Month").click()
  await page.getByRole("option").nth(1).click()
  await expect(page.getByText(/present, .* of leave/)).toBeVisible()
  await checkPage(page)
  await picture(page, "profile-attendance")
  await page.getByRole("tab", { name: "Leave", exact: true }).click()
  await expect(page.getByText("Casual leave")).toBeVisible()
  await picture(page, "profile-leave")
  expect(problems).toEqual([])
})

test("somebody joins, checks in, asks for leave, and leaves again", async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000)
  page.setDefaultTimeout(20_000)
  const problems = watchForProblems(page)
  const email = newEmail("joiner")
  const name = `Joiner ${email.slice(7, 15)}`
  const joined = startOfMonth(addMonths(TODAY, -1))
  await signIn(page, "meena@example.com")

  // HR adds the person, who reports to Priya.
  await page.goto(`${BASE}/chennai/people/employees/new`)
  await page.getByLabel("Name", { exact: true }).fill(name)
  await page.getByLabel("Email").fill(email)
  await page.getByLabel("Job title").fill("Trainee")
  await choose(page, "Department", "Sales")
  await page.locator("#manager").fill("Priya")
  await expect(page.getByRole("option").filter({ hasNotText: "Priya" })).toHaveCount(0)
  await page.getByRole("option", { name: "Priya Raman" }).click()
  await page.getByLabel("First day").fill(joined)
  await page.getByLabel("Probation until").fill(addMonths(joined, 6))
  await picture(page, "new-employee-filled", true)
  await page.getByRole("button", { name: "Add employee" }).click()
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible()
  await expect(page.getByText("Probation", { exact: true })).toBeVisible()
  await page.getByLabel("Sign the appointment letter").click()
  await expect(page.getByText("1 of 6 done")).toBeVisible()
  const profile = page.url()

  // The invite gives them the sign-in, and the same email connects the two.
  await page.goto(`${BASE}/chennai/settings/team`)
  await page.getByRole("button", { name: "Invite person" }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("Email").fill(email)
  await dialog.getByLabel("Role").click()
  await page.getByRole("option", { name: "Employee", exact: true }).click()
  await dialog.getByRole("button", { name: "Send invite" }).click()
  await expect(dialog).toBeHidden()

  const context = await browser.newContext(test.info().project.use)
  const own = await context.newPage()
  const ownProblems = watchForProblems(own)
  await register(own, name, email)
  await own.getByRole("button", { name: "Join" }).click()
  await own.waitForURL("**/organisations/meenakshi-textiles*")
  await own.goto(`http://localhost:3100${BASE}/chennai`)
  await expect(own.getByText("You have not checked in")).toBeVisible()
  await picture(own, "employee-home")
  await own.getByRole("button", { name: "Check in", exact: true }).click()
  await expect(own.getByText(/You have been here since/)).toBeVisible()
  await own.getByRole("button", { name: "Check out" }).click()
  await expect(own.getByText("You did this just now")).toBeVisible()

  // They see their own work, and links only to what they may open.
  await own.getByRole("link", { name: "Open my work" }).click()
  await expect(own.getByText("What HR has about me")).toBeVisible()
  await expect(own.getByRole("link", { name: "Invoices" })).toHaveCount(0)
  await own.goto(`http://localhost:3100${BASE}/chennai/people/employees`)
  await expect(own.getByText("Your role does not show employees")).toBeVisible()
  await own.goto(`http://localhost:3100${BASE}/chennai/people/me`)
  await isLoaded(own)
  await checkPage(own)
  await picture(own, "my-work", true)

  let from = addDays(TODAY, 40)
  while (new Date(from).getUTCDay() !== 2) from = addDays(from, 1)
  await own.getByRole("button", { name: "Ask for leave" }).click()
  const asking = own.getByRole("dialog")
  await asking.getByLabel("Kind of leave").click()
  await own.getByRole("option", { name: /Unpaid leave/ }).click()
  await asking.getByLabel("First day").fill(from)
  await asking.getByLabel("Last day").fill(from)
  await asking.getByLabel("How long").click()
  await own.getByRole("option", { name: "The first half" }).click()
  await asking.getByLabel("Reason").fill("Bank visit")
  await picture(own, "ask-for-leave")
  await asking.getByRole("button", { name: "Ask for leave" }).click()
  await expect(own.getByText("Sent to be approved")).toBeVisible()
  await expect(own.getByText("Waiting", { exact: true })).toBeVisible()

  // Last month they never checked in. The first Tuesday was a mistake of the device.
  await own.getByLabel("Month").click()
  await own.getByRole("option").nth(1).click()
  let tuesday = joined
  while (new Date(tuesday).getUTCDay() !== 2) tuesday = addDays(tuesday, 1)
  await own
    .locator("td button", { hasText: /^\d+$/ })
    .nth(Number(tuesday.slice(8)) - 1)
    .click()
  const day = own.getByRole("dialog")
  await expect(day.getByText("Absent.")).toBeVisible()
  await day.getByRole("button", { name: "Correct this day" }).click()
  await day.getByLabel("Reason").fill("The device was broken")
  await picture(own, "ask-for-correction")
  await day.getByRole("button", { name: "Ask for correction" }).click()
  await expect(own.getByText(/Correction for .* is waiting/)).toBeVisible()

  // Their manager decides both.
  const managerContext = await browser.newContext(test.info().project.use)
  const manager = await managerContext.newPage()
  await signIn(manager, "priya@example.com")
  for (const title of [`Unpaid leave of ${name}`, `Attendance of ${name}`]) {
    await manager.goto(`http://localhost:3100${BASE}/chennai/approvals`)
    await manager.getByText(title).first().click()
    await expect(
      manager.getByRole("button", { name: "Approve", exact: true })
    ).toBeVisible()
    await picture(manager, title.startsWith("Unpaid") ? "approve-leave" : "approve-day")
    await manager.getByLabel("Remark").fill("Checked")
    await manager.getByRole("button", { name: "Approve", exact: true }).click()
    await expect(manager.getByText("Approved", { exact: true }).first()).toBeVisible()
  }
  await own.reload()
  await expect(own.getByText("Approved", { exact: true })).toBeVisible()
  await expect(own.getByText(/Correction for .* is waiting/)).toHaveCount(0)

  // HR loads a file of the device, in which one code is unknown.
  await page.goto(profile)
  const code = /CHN-\d+/.exec(await page.locator("header p").nth(1).innerText())![0]
  const wednesday = addDays(tuesday, 1)
  const lines = [
    "Employee code,Date,Time",
    `${code},${wednesday},09:28`,
    `${code},${wednesday},18:40`,
    `NOBODY-1,${wednesday},09:00`,
    // Came in the month before, and nobody knows when they left.
    `${code},${addDays(joined, 9)},09:30`,
  ]
  await page.goto(`${BASE}/chennai/people/attendance`)
  await page.getByRole("button", { name: "Load file" }).click()
  await page.getByLabel("CSV file").setInputFiles({
    name: "device.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(lines.join("\n")),
  })
  await page.getByRole("dialog").getByRole("button", { name: "Load file" }).click()
  await expect(page.getByText("3 check-ins added")).toBeVisible()
  await expect(page.getByText(/NOBODY-1/)).toBeVisible()
  await picture(page, "file-loaded")
  await page.getByRole("button", { name: "Done" }).click()

  // A month with open days cannot be closed, and the reasons are named.
  await page.getByLabel("Month").click()
  await page.getByRole("option").nth(1).click()
  await page.getByRole("button", { name: "Close month" }).click()
  await expect(page.getByText("Still to do")).toBeVisible()
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Close month" })
  ).toBeDisabled()
  await picture(page, "close-month")
  await page.keyboard.press("Escape")
  await page.getByLabel("Employee", { exact: true }).fill(name)
  await expect(page.getByRole("link", { name }).filter({ visible: true })).toHaveCount(1)
  await checkPage(page)

  // They give notice. The tasks for leaving appear.
  await page.goto(profile)
  await page.getByRole("button", { name: "Change", exact: true }).click()
  await page.getByRole("menuitem", { name: "Last day" }).click()
  await page.getByRole("button", { name: "Save last day" }).click()
  // The approved leave lies after the last day, so it has to go first.
  await expect(page.getByText("They have leave after this day")).toBeVisible()
  await own.getByRole("button", { name: "Cancel", exact: true }).click()
  await own.getByRole("button", { name: "Cancel leave" }).click()
  await expect(own.getByText("Cancelled", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Save last day" }).click()
  await expect(page.getByText("On notice")).toBeVisible()
  await expect(page.getByText("Before the last day")).toBeVisible()
  await checkPage(page)
  await picture(page, "leaving", true)

  expect(problems).toEqual([])
  expect(ownProblems).toEqual([])
  await context.close()
  await managerContext.close()
})

test("HR keeps a paper of an employee, and nobody else sees it", async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  await page.goto(`${CHENNAI}/people/employees`)
  await page.getByLabel("Search employees").fill("Divya")
  await page
    .getByRole("link", { name: "Divya Krishnan" })
    .filter({ visible: true })
    .first()
    .click()
  await page.getByRole("tab", { name: "Files" }).click()
  await page.getByRole("button", { name: "Add file" }).first().click()
  const form = page.getByRole("dialog")
  const name = `letter-${Date.now()}`
  // A program that only calls itself a PDF.
  await form.getByLabel("File", { exact: true }).setInputFiles({
    name: `${name}.pdf`,
    mimeType: "application/pdf",
    buffer: Buffer.from("<script>alert(1)</script>"),
  })
  await form.getByRole("button", { name: "Add file" }).click()
  await expect(
    form.getByText("Only PDF, JPG and PNG files can be kept here.")
  ).toBeVisible()
  await checkPage(page)
  const content = Buffer.from(`%PDF-1.7\n${name}`)
  await form.getByLabel("File", { exact: true }).setInputFiles({
    name: `${name}.pdf`,
    mimeType: "application/pdf",
    buffer: content,
  })
  await form.getByRole("button", { name: "Add file" }).click()
  await expect(page.getByText(`${name}.pdf`)).toBeVisible()
  await checkPage(page)

  const saving = page.waitForEvent("download")
  await page.getByRole("link", { name: `Download ${name}.pdf` }).click()
  const saved = await saving
  expect(saved.suggestedFilename()).toBe(`${name}.pdf`)
  const address = saved.url()

  const other = await page.context().browser()!.newContext()
  const visitor = await other.newPage()
  expect((await visitor.request.get(address)).status()).toBe(401)
  await signIn(visitor, "priya@example.com")
  expect((await visitor.request.get(address)).status()).toBe(404)
  await other.close()

  await page
    .getByRole("listitem")
    .filter({ hasText: name })
    .getByRole("button", { name: "Remove" })
    .click()
  await page.getByRole("button", { name: "Remove for good" }).click()
  await expect(page.getByRole("listitem").filter({ hasText: name })).toHaveCount(0)
  expect(problems).toEqual([
    // The browser itself reports the refused file above.
    expect.stringContaining("400"),
  ])
})
