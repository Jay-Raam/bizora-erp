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

test("buttons are bought in boxes and sold in pieces", async ({ page }) => {
  const problems = watchForProblems(page)
  const stamp = Date.now()
  const name = `Brass button ${stamp}`
  await signIn(page, "meena@example.com")
  await page.goto(`${CHENNAI}/stock/items`)
  await page.getByRole("button", { name: "Add item" }).click()
  await field(page, "name").fill(name)
  await field(page, "code").fill(`BB-${stamp}`)
  await field(page, "hsn").fill("9606")
  await field(page, "packUnit").click()
  await page.getByRole("option", { name: "box", exact: true }).click()
  await field(page, "saleRate").fill("15")
  await field(page, "purchaseRate").fill("10")
  await page.getByRole("button", { name: "Add item" }).last().click()
  await expect(page.getByText("Enter how many are in it.")).toBeVisible()
  await page.getByLabel("How many pcs in one box").fill("12")
  await checkPage(page)
  await picture(page, "unit-item")
  await page.getByRole("button", { name: "Add item" }).last().click()
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible()
  await expect(page.getByText("box of 12 pcs").first()).toBeVisible()
  const item = page.url()

  await page.goto(`${CHENNAI}/purchases/bills/new`)
  await pick(page, "contact", "Surat Mills")
  await field(page, "reference").fill(`BB-${stamp}`)
  await pick(page, "item-0", name)
  await expect(field(page, "rate-0")).toHaveValue("10.00")
  await field(page, "quantity-0").fill("10")
  await page.getByLabel("Unit").selectOption("box")
  // The rate is for one box now.
  await expect(field(page, "rate-0")).toHaveValue("120.00")
  await expect(page.getByText("120 pcs").first()).toBeVisible()
  await checkPage(page)
  await picture(page, "unit-bill")
  await page.getByRole("button", { name: "Issue bill" }).click()
  await expect(page.getByText("Open", { exact: true })).toBeVisible()
  await expect(page.getByRole("cell", { name: "10 box 120 pcs" })).toBeVisible()
  await checkPage(page)

  await page.goto(`${CHENNAI}/sales/invoices/new`)
  await pick(page, "contact", "Anitha Tailors")
  await pick(page, "item-0", name)
  await page.getByLabel("Unit").selectOption("box")
  await expect(field(page, "rate-0")).toHaveValue("180.00")
  await field(page, "quantity-0").fill("11")
  await expect(page.getByText("Only 120 pcs in stock")).toBeVisible()
  await page.getByLabel("Unit").selectOption("")
  await expect(field(page, "rate-0")).toHaveValue("15.00")
  await page.getByRole("button", { name: "Issue invoice" }).click()
  await expect(page.getByRole("link", { name: "Record money received" })).toBeVisible()

  await page.goto(item)
  await expect(page.getByText("109 pcs").first()).toBeVisible()
  await expect(page.getByText("9 box and 1 pcs").first()).toBeVisible()
  await checkPage(page)
  await picture(page, "unit-stock")
  expect(problems).toEqual([])
})
