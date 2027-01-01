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

test("a wholesale customer gets wholesale rates", async ({ page }) => {
  const problems = watchForProblems(page)
  const stamp = Date.now()
  const name = `Wholesale ${stamp}`
  await signIn(page, "meena@example.com")
  await page.goto(`${CHENNAI}/stock/price-lists`)
  await page.getByRole("button", { name: "New price list" }).click()
  await page.getByLabel("Name").fill(name)
  await page.getByRole("button", { name: "Add price list" }).click()
  await expect(page.getByText("Enter a percentage.")).toBeVisible()
  await page.getByLabel("Percent").fill("50")
  await checkPage(page)
  await picture(page, "price-list-new")
  await page.getByRole("button", { name: "Add price list" }).click()
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible()
  await expect(page.getByText("50% below the normal rate").first()).toBeVisible()

  await pick(page, "rate-item", "Linen shirting")
  const note = (await page.getByText(/^Normally .* with this list/).textContent())!
  const half = Number(note.match(/list ₹([\d,.]+)/)![1].replaceAll(",", "")).toFixed(2)
  const full = Number(
    note
      .match(/Normally ₹([\d,.]+)/)![1]
      .replace(/[,]/g, "")
      .replace(/\.$/, "")
  ).toFixed(2)
  await page.getByLabel("Rate in rupees").fill("123.45")
  await page.getByRole("button", { name: "Save rate" }).click()
  await expect(page.getByText("₹123.45").first()).toBeVisible()
  await checkPage(page)
  await picture(page, "price-list")

  await page.goto(`${CHENNAI}/sales/customers`)
  await page.getByRole("button", { name: /(Add|New) customer/ }).click()
  await page.getByLabel("Name").fill(`Dealer ${stamp}`)
  await page.getByLabel("Price list").click()
  await page.getByRole("option", { name }).click()
  await checkPage(page)
  await picture(page, "price-list-customer")
  await page.getByRole("button", { name: "Add customer" }).last().click()
  await expect(
    page.getByRole("heading", { level: 1, name: `Dealer ${stamp}` })
  ).toBeVisible()
  await expect(page.getByText(name).first()).toBeVisible()

  // Its own rate, for a customer who was there first.
  await page.goto(`${CHENNAI}/sales/invoices/new`)
  await pick(page, "contact", `Dealer ${stamp}`)
  await expect(page.getByText(`Price list: ${name}`)).toBeVisible()
  await pick(page, "item-0", "Linen shirting")
  await expect(field(page, "rate-0")).toHaveValue("123.45")
  await checkPage(page)
  await picture(page, "price-list-invoice")
  // Another customer pays the normal rate, and the first one their own again.
  await pick(page, "contact", "Anitha Tailors")
  await expect(field(page, "rate-0")).toHaveValue(full)
  await pick(page, "contact", `Dealer ${stamp}`)
  await expect(field(page, "rate-0")).toHaveValue("123.45")
  // A typed rate stays.
  await field(page, "rate-0").fill("99")
  await pick(page, "contact", "Anitha Tailors")
  await expect(page.getByText(`Price list: ${name}`)).toBeHidden()
  await page.waitForLoadState("networkidle")
  await expect(field(page, "rate-0")).toHaveValue("99")

  // Without its own rate the item follows the percentage.
  await page.goto(`${CHENNAI}/stock/price-lists`)
  await page.getByRole("link", { name: new RegExp(name) }).click()
  await page.getByRole("button", { name: /Take away the rate of/ }).click()
  await expect(page.getByRole("button", { name: /Take away the rate of/ })).toBeHidden()
  await page.goto(`${CHENNAI}/sales/invoices/new`)
  await pick(page, "contact", `Dealer ${stamp}`)
  await pick(page, "item-0", "Linen shirting")
  await expect(field(page, "rate-0")).toHaveValue(half)
  expect(problems).toEqual([])
})
