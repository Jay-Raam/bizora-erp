import { expect, test, type Page } from "@playwright/test"
import { checkPage, signIn, watchForProblems } from "./helpers"

const CHENNAI = "/o/meenakshi-textiles/b/chennai"

async function chooseAccount(page: Page, line: number, name: string) {
  await page.locator(`#account-${line}`).fill(name)
  await page.getByRole("option", { name }).first().click()
}

test("a journal: written, approved by someone else, and in the books", async ({
  page,
  browser,
}) => {
  const problems = watchForProblems(page)
  // Its own name, because the desktop and phone tests run together on the same books.
  const memo = `Roof repair ${Date.now()}`
  await signIn(page, "karthik@example.com")
  await page.goto(`${CHENNAI}/accounting/journals/new`)
  await page.getByLabel("What is it for").fill(memo)
  await chooseAccount(page, 0, "Other expenses")
  await page.locator("#debit-0").fill("75,000.50")
  await chooseAccount(page, 1, "Bank")
  await page.locator("#credit-1").fill("75,000")
  await expect(page.getByText("₹0.50 credit")).toBeVisible()
  await page.locator("#credit-1").fill("75,000.50")
  await expect(page.getByText("Equal")).toBeVisible()
  await checkPage(page)
  await page.getByRole("button", { name: "Send journal" }).click()
  await expect(page.getByText("In approval").first()).toBeVisible()
  await expect(page.getByText("No number yet")).toBeVisible()
  const journal = page.url()

  // Karthik asked for it, so he cannot decide it. Priya can.
  const managerContext = await browser.newContext()
  const manager = await managerContext.newPage()
  const managerProblems = watchForProblems(manager)
  await signIn(manager, "priya@example.com")
  await manager.goto(`${CHENNAI}/approvals`)
  await manager.getByRole("button", { name: new RegExp(memo) }).click()
  await expect(manager.getByRole("heading", { level: 2, name: memo })).toBeVisible()
  await manager.getByRole("button", { name: "Reject" }).click()
  await expect(manager.getByText("Say why, so the person can fix it.")).toBeVisible()
  await checkPage(manager)
  await manager.getByLabel("Remark").fill("Checked")
  await manager.getByRole("button", { name: "Approve", exact: true }).click()
  await expect(manager.getByText("Approved").first()).toBeVisible()
  await managerContext.close()

  await page.goto(journal)
  await expect(page.getByText("Posted", { exact: true })).toBeVisible()
  await expect(page.getByText(/JV\/CHN\/\d\d-\d\d\/\d{4}/)).toBeVisible()
  await page.goto(`${CHENNAI}/accounting/trial-balance`)
  await expect(page.getByText("Debits and credits are equal.")).toBeVisible()
  await checkPage(page)
  await page.getByRole("link", { name: "Bank", exact: true }).click()
  // The newest entries come last, and earlier test runs may have filled the first page.
  const entry = page.getByRole("link", { name: memo })
  const more = page.getByRole("button", { name: "Show more" })
  await expect(async () => {
    if (await more.isVisible()) await more.click()
    await expect(entry).toBeVisible({ timeout: 2_000 })
  }).toPass()
  await checkPage(page)

  for (const screen of ["accounts", "journals", "closing"]) {
    await page.goto(`${CHENNAI}/accounting/${screen}`)
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
    await checkPage(page)
  }
  expect([...problems, ...managerProblems]).toEqual([])
})

test("an owner builds an approval rule without code", async ({ page }) => {
  const problems = watchForProblems(page)
  const name = `Very large ${Date.now()}`
  await signIn(page, "meena@example.com")
  await page.goto(`${CHENNAI}/settings/approval-rules`)
  await page.getByRole("button", { name: "Add rule" }).first().click()
  await page.getByLabel("Name").fill(name)
  await page.getByRole("button", { name: "Add condition" }).click()
  await page.getByRole("menuitem", { name: "The amount is" }).click()
  await expect(page.getByRole("menu")).toHaveCount(0)
  // An empty amount would mean every journal. Enter sends the form while the box is still open.
  await page.getByLabel("Amount in rupees").press("Enter")
  await expect(page.getByText("Enter the amount of this condition.")).toBeVisible()
  await page.getByLabel("Amount in rupees").fill("5,00,000")
  await page.getByLabel("Time limit").click()
  await page.getByLabel("Days", { exact: true }).fill("")
  await page.getByLabel("Hours", { exact: true }).fill("8")
  await page.getByRole("button", { name: "Add level" }).click()
  await page.getByLabel("Approver 1").last().click()
  await page.getByRole("option", { name: "An owner" }).click()
  await checkPage(page)
  await page.getByRole("button", { name: "Add rule" }).last().click()
  await expect(page.getByText(name)).toBeVisible()
  const rule = page.getByRole("list").filter({ hasText: "Level 1, 8 h" }).last()
  await expect(rule).toContainText("anyone who approves there")
  await expect(rule).toContainText("an owner")
  await checkPage(page)
  expect(problems).toEqual([])
})
