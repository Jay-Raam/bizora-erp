import { expect, test, type Page } from "@playwright/test"
import { checkPage, signIn, watchForProblems } from "./helpers"

const ASSETS = "/o/meenakshi-textiles/b/chennai/accounting/assets"
const field = (page: Page, name: string) => page.locator(`[id="${name}"]`)
const picture = async (page: Page, name: string) => {
  if (process.env.PICTURES)
    await page.screenshot({
      path: `${process.env.PICTURES}/${test.info().project.name}-${name}.png`,
    })
}

test("a machine loses value each month, and leaves the books when it is sold", async ({
  page,
}) => {
  const problems = watchForProblems(page)
  const name = `Loom ${Date.now()}`
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
  const [year, month] = today.split("-").map(Number)
  const lastMonth = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7)
  await signIn(page, "meena@example.com")
  await page.goto(ASSETS)
  await page.getByRole("button", { name: "Add asset" }).click()
  await page.getByRole("button", { name: "Add asset" }).last().click()
  await expect(page.getByText("Enter what it cost.")).toBeVisible()
  await expect(page.getByText("Enter its life in years.")).toBeVisible()
  await field(page, "name").fill(name)
  await field(page, "number").fill("SN-42")
  await field(page, "usedFrom").fill(`${lastMonth}-01`)
  await field(page, "cost").fill("3,65,000")
  await field(page, "accountId").click()
  await page.getByRole("option", { name: "Furniture and equipment" }).click()
  await field(page, "life").fill("10")
  await checkPage(page)
  await picture(page, "asset-form")
  await page.getByRole("button", { name: "Add asset" }).last().click()
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible()
  await expect(page.getByText("₹3,65,000.00").first()).toBeVisible()
  await expect(page.getByRole("heading", { name: "Year by year" })).toBeVisible()
  await checkPage(page)
  const asset = page.url()

  await page.goto(ASSETS)
  await page.getByRole("button", { name: "Book depreciation" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByText(name)).toBeVisible()
  await checkPage(page)
  await picture(page, "depreciation")
  await dialog.getByRole("button", { name: "Book it" }).click()
  await expect(page.getByText("Depreciation booked", { exact: true })).toBeVisible()
  await expect(page.getByRole("heading", { name: "Booked depreciation" })).toBeVisible()
  await checkPage(page)
  await picture(page, "assets")
  // Nothing is left for the same month.
  await page.getByRole("button", { name: "Book depreciation" }).click()
  await expect(dialog.getByText(/There is nothing to book until/)).toBeVisible()
  await expect(dialog.getByRole("button", { name: "Book it" })).toBeDisabled()

  await page.goto(asset)
  await expect(page.getByRole("heading", { name: "In the books" })).toBeVisible()
  await checkPage(page)
  await picture(page, "asset")
  await page.getByRole("button", { name: "Sell or throw away" }).click()
  await dialog.getByRole("button", { name: "Take it out of the books" }).click()
  await expect(dialog.getByText("Enter the price.")).toBeVisible()
  await field(page, "leaving-price").fill("300000")
  await checkPage(page)
  await picture(page, "asset-leaving")
  await dialog.getByRole("button", { name: "Take it out of the books" }).click()
  await expect(page.getByText("No longer in use")).toBeVisible()
  await expect(page.getByText("Sold, with an invoice")).toBeVisible()
  await page.getByRole("button", { name: "Bring it back" }).click()
  await page.getByRole("button", { name: "Bring it back" }).last().click()
  await expect(page.getByRole("button", { name: "Sell or throw away" })).toBeVisible()
  await expect(page.getByText("No longer in use")).toBeHidden()

  // Thrown away, so that the next run of this test starts without it.
  await page.getByRole("button", { name: "Sell or throw away" }).click()
  await dialog.getByRole("combobox", { name: "What happened" }).click()
  await page.getByRole("option", { name: "Thrown away or lost" }).click()
  await dialog.getByRole("button", { name: "Take it out of the books" }).click()
  await expect(page.getByText("No longer in use")).toBeVisible()
  await page.goto(ASSETS)
  await page.getByRole("tab", { name: "Sold or thrown away" }).click()
  await expect(page.getByText(name).filter({ visible: true }).first()).toBeVisible()
  expect(problems).toEqual([])
})
