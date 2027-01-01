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

test("goods leave with a challan, and the invoice follows", async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  // Bought here, so that there is something to send.
  await page.goto(`${CHENNAI}/purchases/bills/new`)
  await pick(page, "contact", "Surat Mills")
  await field(page, "reference").fill(`D-${Date.now()}`)
  await pick(page, "item-0", "Linen shirting")
  await field(page, "quantity-0").fill("5")
  await field(page, "rate-0").fill("300")
  await page.getByRole("button", { name: "Issue bill" }).click()
  await expect(page.getByText("Open", { exact: true })).toBeVisible()

  await page.goto(`${CHENNAI}/sales/orders/new`)
  await pick(page, "contact", "Anitha Tailors")
  await pick(page, "item-0", "Linen shirting")
  await field(page, "quantity-0").fill("2")
  await page.getByRole("button", { name: "Issue sales order" }).click()
  await page.getByRole("button", { name: "Send the goods first" }).click()
  await expect(
    page.getByRole("heading", { level: 1, name: "Edit delivery challan" })
  ).toBeVisible()
  await expect(page.getByText("The goods leave your stock at once.")).toBeVisible()
  await expect(page.getByLabel("Invoice by")).toBeVisible()
  await checkPage(page)
  await picture(page, "challan-form")
  await page.getByRole("button", { name: "Issue delivery challan" }).click()
  await expect(page.getByText(/CHN\/\d{4}\/DC\d+/).first()).toBeVisible()
  await expect(
    page.getByRole("button", { name: "Cancel delivery challan" })
  ).toBeVisible()
  await expect(page.getByRole("button", { name: "Close order" })).toBeHidden()
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible()
  await checkPage(page)
  await picture(page, "challan")
  const challan = page.url()

  await page.getByRole("button", { name: "Export PDF" }).click()
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save PDF" }).click(),
  ])
  expect(download.suggestedFilename()).toContain("Delivery challan")
  if (process.env.PICTURES) await download.saveAs(".local/pdf/challan.pdf")

  await page.getByRole("button", { name: "Make the invoice" }).click()
  await expect(
    page.getByRole("heading", { level: 1, name: "Edit invoice" })
  ).toBeVisible()
  // These have left the stock already.
  await expect(page.getByText(/^Only .* in stock$/)).toBeHidden()
  await page.getByRole("button", { name: "Issue invoice" }).click()
  await expect(page.getByText("Still to receive")).toBeVisible()
  await page.goto(challan)
  await expect(page.getByText("Done", { exact: true })).toBeVisible()
  await page.goto(`${CHENNAI}/sales/challans`)
  await expect(
    page.getByRole("heading", { level: 1, name: "Delivery challans" })
  ).toBeVisible()
  await checkPage(page)
  await picture(page, "challans-list")
  expect(problems).toEqual([])
})
