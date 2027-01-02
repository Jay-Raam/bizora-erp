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

test("the lorry counts in what the cloth costs", async ({ page }) => {
  const problems = watchForProblems(page)
  const stamp = Date.now()
  const name = `Silk roll ${stamp}`
  await signIn(page, "meena@example.com")
  await page.goto(`${CHENNAI}/stock/items`)
  await page.getByRole("button", { name: "Add item" }).click()
  await field(page, "name").fill(name)
  await field(page, "code").fill(`SR-${stamp}`)
  await field(page, "hsn").fill("5007")
  await page.getByRole("button", { name: "Add item" }).last().click()
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible()
  const item = page.url()

  // The goods and their lorry on one bill.
  await page.goto(`${CHENNAI}/purchases/bills/new`)
  await pick(page, "contact", "Surat Mills")
  await field(page, "reference").fill(`SR-${stamp}`)
  await pick(page, "item-0", name)
  await field(page, "quantity-0").fill("10")
  await field(page, "rate-0").fill("1000")
  await page.getByRole("button", { name: "Add another cost" }).click()
  await field(page, "description-1").fill("Lorry from Surat")
  await page.getByLabel("Account").last().click()
  await page.getByRole("option", { name: "Transport" }).click()
  await field(page, "quantity-1").fill("1")
  await field(page, "rate-1").fill("500")
  await page.getByRole("button", { name: "Issue bill" }).click()
  await expect(page.getByText("Open", { exact: true })).toBeVisible()

  await page.getByRole("button", { name: "Add freight" }).click()
  const dialog = page.getByRole("dialog")
  await expect(field(page, "freight-amount")).toHaveValue("500.00")
  await field(page, "freight-amount").fill("600")
  await dialog.getByRole("button", { name: "Add to the cost" }).click()
  await expect(dialog.getByText("Only ₹500.00 of it is left.")).toBeVisible()
  await field(page, "freight-amount").fill("500")
  await checkPage(page)
  await picture(page, "freight-dialog")
  await dialog.getByRole("button", { name: "Add to the cost" }).click()
  await expect(
    page.getByRole("heading", { name: "Freight in the cost of goods" })
  ).toBeVisible()
  await expect(page.getByRole("button", { name: "Cancel bill" })).toBeHidden()
  await checkPage(page)
  await picture(page, "freight-bill")
  const bill = page.url()

  await page.goto(item)
  // ₹10,500 for ten.
  await expect(page.getByText("₹1,050.00").first()).toBeVisible()
  await expect(page.getByText("Cost only")).toBeVisible()
  await checkPage(page)
  await picture(page, "freight-item")

  await page.goto(bill)
  await page.getByRole("button", { name: "Take back" }).click()
  await page.getByRole("button", { name: "Take it back" }).click()
  await expect(page.getByRole("button", { name: "Cancel bill" })).toBeVisible()
  await page.goto(item)
  await expect(page.getByText("₹1,000.00").first()).toBeVisible()
  expect(problems).toEqual([])
})
