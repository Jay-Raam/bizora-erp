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

test("an order goes out in two parts", async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  // Bought here, so that there is something to send.
  await page.goto(`${CHENNAI}/purchases/bills/new`)
  await pick(page, "contact", "Surat Mills")
  await field(page, "reference").fill(`P-${Date.now()}`)
  await pick(page, "item-0", "Linen shirting")
  await field(page, "quantity-0").fill("10")
  await field(page, "rate-0").fill("300")
  await page.getByRole("button", { name: "Issue bill" }).click()
  await expect(page.getByText("Open", { exact: true })).toBeVisible()

  await page.goto(`${CHENNAI}/sales/orders/new`)
  await pick(page, "contact", "Anitha Tailors")
  await pick(page, "item-0", "Linen shirting")
  await field(page, "quantity-0").fill("10")
  await page.getByRole("button", { name: "Issue sales order" }).click()
  await expect(page.getByRole("button", { name: "Send the goods first" })).toBeVisible()
  const order = page.url()

  await page.getByRole("button", { name: "Send the goods first" }).click()
  await expect(page.getByText(/This is all that is left on the order/)).toBeVisible()
  await expect(field(page, "quantity-0")).toHaveValue("10")
  await field(page, "quantity-0").fill("6")
  await checkPage(page)
  await picture(page, "part-draft")
  await page.getByRole("button", { name: "Issue delivery challan" }).click()
  await expect(
    page.getByRole("button", { name: "Cancel delivery challan" })
  ).toBeVisible()

  await page.goto(order)
  await expect(page.getByText("4 left")).toBeVisible()
  await expect(page.getByText("Open", { exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "Cancel sales order" })).toBeHidden()
  await checkPage(page)
  await picture(page, "part-order")
  await page.goto(`${CHENNAI}/reports/openSalesOrders`)
  await expect(
    page.getByText("Still to send").filter({ visible: true }).first()
  ).toBeVisible()
  await checkPage(page)
  await picture(page, "part-report")
  await page.goto(order)
  await page.getByRole("button", { name: "Make the invoice" }).click()
  await expect(field(page, "quantity-0")).toHaveValue("4")
  await page.getByRole("button", { name: "Issue invoice" }).click()
  await expect(page.getByRole("link", { name: "Record money received" })).toBeVisible()

  await page.goto(order)
  await expect(page.getByText("Done", { exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: "Make the invoice" })).toBeHidden()
  expect(problems).toEqual([])
})
