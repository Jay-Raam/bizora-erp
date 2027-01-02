import { expect, test, type Page } from "@playwright/test"
import { checkPage, signIn, watchForProblems } from "./helpers"

const CHENNAI = "/o/meenakshi-textiles/b/chennai"
const field = (page: Page, name: string) => page.locator(`[id="${name}"]`)
async function pick(page: Page, box: string, name: string) {
  await field(page, box).fill(name)
  await page.getByRole("option", { name }).first().click()
}
const picture = async (page: Page, name: string) => {
  if (process.env.PICTURES)
    await page.screenshot({
      path: `${process.env.PICTURES}/${test.info().project.name}-${name}.png`,
    })
}

test("an invoice is closed with TDS, and another one is given up", async ({ page }) => {
  const problems = watchForProblems(page)
  const name = `Held ${Date.now()}`
  await signIn(page, "meena@example.com")
  await page.goto(`${CHENNAI}/sales/customers`)
  await page.getByRole("button", { name: /(Add|New) customer/ }).click()
  await page.getByLabel("Name").fill(name)
  await page.getByRole("button", { name: "Add customer" }).last().click()
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible()

  const invoice = async () => {
    await page.goto(`${CHENNAI}/sales/invoices/new`)
    await pick(page, "contact", name)
    await page.getByRole("button", { name: "Add another charge" }).click()
    await page.getByRole("button", { name: "Remove line 1" }).click()
    await field(page, "description-0").fill("Design work")
    await field(page, "quantity-0").fill("1")
    await field(page, "rate-0").fill("100000")
    await page.getByRole("button", { name: "Issue invoice" }).click()
    await expect(page.getByRole("button", { name: "Close without money" })).toBeVisible()
    return page.url()
  }
  const first = await invoice()
  await page.getByRole("link", { name: "Record money received" }).click()
  await expect(page.getByText(/TDS they held back, on ₹1,00,000\.00/)).toBeVisible()
  const amount = field(page, "amount")
  await expect(amount).toHaveValue("118000.00")
  // The money follows the tax that was held back.
  await field(page, "settles.0.tds").fill("2000")
  await expect(field(page, "settles.0.amount")).toHaveValue("116000.00")
  await expect(amount).toHaveValue("116000.00")
  await checkPage(page)
  await picture(page, "tds-receipt")
  await page.getByRole("button", { name: "Record money received" }).click()
  await expect(page.getByText("TDS held back")).toBeVisible()
  await expect(page.getByText("₹2,000.00")).toBeVisible()
  await page.goto(first)
  await expect(page.getByText("Paid", { exact: true })).toBeVisible()
  await expect(page.getByText(/^TDS held back, /)).toBeVisible()
  await expect(page.getByRole("button", { name: "Close without money" })).toBeHidden()
  await checkPage(page)

  const second = await invoice()
  await page.getByRole("button", { name: "Close without money" }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("button", { name: "2%", exact: true }).click()
  await expect(field(page, "deduction-amount")).toHaveValue("2000.00")
  await checkPage(page)
  await picture(page, "tds-dialog")
  await dialog.getByRole("button", { name: "Note the TDS" }).click()
  await expect(page.getByText("Part paid", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Close without money" }).click()
  await dialog.getByRole("combobox", { name: "Why" }).click()
  await page.getByRole("option", { name: "They will never pay it (bad debt)" }).click()
  await expect(field(page, "deduction-amount")).toHaveValue("116000.00")
  await dialog.getByRole("button", { name: "Write it off" }).click()
  await expect(dialog.getByText("Say why.")).toBeVisible()
  await field(page, "deduction-note").fill("The shop has closed")
  await checkPage(page)
  await picture(page, "bad-debt")
  await dialog.getByRole("button", { name: "Write it off" }).click()
  await expect(page.getByText("Written off", { exact: true })).toBeVisible()
  await checkPage(page)
  await picture(page, "written-off")
  // They pay after all.
  await page
    .getByRole("listitem")
    .filter({ hasText: "Written off," })
    .getByRole("button", { name: "Cancel" })
    .click()
  await page.getByRole("button", { name: "Open it again" }).click()
  await expect(page.getByText("Part paid", { exact: true })).toBeVisible()
  expect(page.url()).toBe(second)

  await page.goto(`${CHENNAI}/reports/customerTds`)
  await expect(page.getByText(name).filter({ visible: true }).first()).toBeVisible()
  await checkPage(page)
  await picture(page, "tds-report")
  expect(problems).toEqual([])
})
