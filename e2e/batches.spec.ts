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
const dayFromNow = (days: number) =>
  new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10)

test("goods with an expiry date come in by batch, and the oldest goes first", async ({
  page,
}) => {
  const problems = watchForProblems(page)
  const stamp = Date.now()
  const name = `Herbal dye ${stamp}`
  await signIn(page, "meena@example.com")
  await page.goto(`${CHENNAI}/stock/items`)
  await page.getByRole("button", { name: "Add item" }).click()
  await field(page, "name").fill(name)
  await field(page, "code").fill(`DYE-${stamp}`)
  await field(page, "hsn").fill("3203")
  await field(page, "saleRate").fill("250")
  await page.getByLabel(/It has batches/).click()
  await checkPage(page)
  await page.getByRole("button", { name: "Add item" }).last().click()
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible()
  const item = page.url()

  // Two batches on one bill. The one that came first lasts longer.
  await page.goto(`${CHENNAI}/purchases/bills/new`)
  await pick(page, "contact", "Surat Mills")
  await field(page, "reference").fill(`DYE-${stamp}`)
  await pick(page, "item-0", name)
  await field(page, "quantity-0").fill("10")
  await field(page, "rate-0").fill("100")
  await page.getByRole("button", { name: "Issue bill" }).click()
  await expect(page.getByText("Enter the batch number.")).toBeVisible()
  await expect(page).toHaveURL(/bills\/new/)
  await field(page, "batch-0").fill("LONG-1")
  await field(page, "expires-0").fill(dayFromNow(300))
  await page.getByRole("button", { name: "Add item" }).click()
  await pick(page, "item-1", name)
  await field(page, "quantity-1").fill("4")
  await field(page, "rate-1").fill("100")
  await field(page, "batch-1").fill("SHORT-1")
  await field(page, "expires-1").fill(dayFromNow(30))
  await checkPage(page)
  await picture(page, "batch-bill")
  await page.getByRole("button", { name: "Issue bill" }).click()
  await expect(page.getByText("Open", { exact: true })).toBeVisible()
  await expect(page.getByText(/batch LONG-1, expires/)).toBeVisible()

  await page.goto(`${CHENNAI}/sales/invoices/new`)
  await pick(page, "contact", "Anitha Tailors")
  await pick(page, "item-0", name)
  await field(page, "quantity-0").fill("6")
  await field(page, "batch-0").click()
  await expect(page.getByRole("option", { name: /^SHORT-1: 4/ })).toBeVisible()
  await picture(page, "batch-invoice")
  await page.getByRole("option", { name: "What expires first" }).click()
  await checkPage(page)
  await page.getByRole("button", { name: "Issue invoice" }).click()
  await expect(page.getByText(/batch SHORT-1, expires .+; LONG-1, expires/)).toBeVisible()
  await checkPage(page)

  await page.goto(item)
  await expect(page.getByRole("heading", { name: "Batches" })).toBeVisible()
  await expect(page.getByRole("cell", { name: "LONG-1", exact: true })).toBeVisible()
  await expect(page.getByRole("cell", { name: "SHORT-1", exact: true })).toBeHidden()
  await checkPage(page)
  await page.getByRole("button", { name: "Correct batch LONG-1" }).click()
  await field(page, "batch-correct").fill("LONG-2")
  await field(page, "expires-correct").fill(dayFromNow(60))
  await checkPage(page)
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect(page.getByRole("cell", { name: "LONG-2", exact: true })).toBeVisible()
  await picture(page, "batch-item")

  await page.goto(`${CHENNAI}/stock/batches`)
  await page.getByRole("tab", { name: "Expire in 90 days" }).click()
  await page.getByRole("searchbox", { name: "Search batches" }).fill(String(stamp))
  await expect(page.getByText("LONG-2").filter({ visible: true }).first()).toBeVisible()
  await checkPage(page)
  await picture(page, "batch-list")

  // Thrown away with a correction, which also offers the batch.
  await page.goto(`${CHENNAI}/stock/adjustments/new`)
  await field(page, "reason").fill("Broken jars")
  await field(page, "accountId").click()
  await page.getByRole("option", { name: "Stock differences" }).click()
  await pick(page, "item-0", name)
  await page.getByLabel("Quantity").fill("8")
  await field(page, "batch-0").click()
  await page.getByRole("option", { name: /^LONG-2: 8/ }).click()
  await checkPage(page)
  await picture(page, "batch-correction")
  expect(problems).toEqual([])
})
