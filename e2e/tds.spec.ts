import { readFile } from "node:fs/promises"
import { expect, test, type Page } from "@playwright/test"
import { checkPage, signIn, watchForProblems } from "./helpers"

const CHENNAI = "/o/meenakshi-textiles/b/chennai"
const picture = async (page: Page, name: string) => {
  if (process.env.PICTURES)
    await page.screenshot({
      fullPage: true,
      path: `${process.env.PICTURES}/${test.info().project.name}-${name}.png`,
    })
}

test("tax is held back from a vendor's bill, and noted as paid", async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  const name = `Arun Auditors ${Date.now()}`
  await page.goto(`${CHENNAI}/purchases/vendors`)
  await page.getByRole("button", { name: "Add vendor" }).click()
  const sheet = page.getByRole("dialog")
  await sheet.getByLabel("Name").fill(name)
  await sheet.getByLabel("Hold back tax (TDS)").click()
  await page.getByRole("option", { name: "Professional fees, 10%" }).click()
  await sheet.getByLabel("PAN").fill("abc")
  await sheet.getByRole("button", { name: "Add vendor" }).click()
  await expect(sheet.getByText("A PAN looks like ABCPK1234F.")).toBeVisible()
  await sheet.getByLabel("PAN").fill("abcpk1234f")
  await checkPage(page)
  await picture(page, "tds-vendor")
  await sheet.getByRole("button", { name: "Add vendor" }).click()
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible()
  await expect(page.getByText("Professional fees").first()).toBeVisible()

  await page.getByRole("link", { name: "New bill" }).click()
  await expect(page.getByLabel("Hold back tax (TDS)")).toContainText("Professional fees")
  await page.getByLabel("Vendor's bill number").fill(`A-${Date.now()}`)
  // A fee is no item, so the empty line of an item goes and another cost comes.
  await page.getByRole("button", { name: "Add another cost" }).click()
  await page.getByRole("button", { name: "Remove line 1" }).click()
  await page.locator("#description-0").fill("Audit of the year")
  await page.locator("#quantity-0").fill("1")
  await page.locator("#rate-0").fill("60000")
  await checkPage(page)
  await picture(page, "tds-bill-form")
  await page.getByRole("button", { name: "Issue bill" }).click()
  await expect(page.getByText("TDS, 10% of ₹60,000.00")).toBeVisible()
  await expect(page.getByText("Goes to the vendor")).toBeVisible()
  // Still to pay is without the tax, and nothing was paid yet.
  await expect(page.getByText("₹54,000.00").first()).toBeVisible()
  await expect(page.getByText("Part paid")).toBeHidden()
  await checkPage(page)
  await picture(page, "tds-bill")

  await page.goto(`${CHENNAI}/gst/tds`)
  await expect(
    page.getByRole("heading", { level: 1, name: "TDS on bills" })
  ).toBeVisible()
  await expect(page.getByText(/Professional fees, code 1027/).first()).toBeVisible()
  await checkPage(page)
  await picture(page, "tds-page")
  await page
    .getByRole("button", { name: /Note the payment of/ })
    .first()
    .click()
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("BSR code").fill("05103")
  await dialog.getByLabel("Challan number").fill("123")
  await dialog.getByRole("button", { name: "Note the payment" }).click()
  await expect(dialog.getByText("The BSR code has 7 digits.")).toBeVisible()
  await dialog.getByLabel("BSR code").fill("0510308")
  await checkPage(page)
  await picture(page, "tds-pay")
  await dialog.getByRole("button", { name: "Note the payment" }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText(/BSR 0510308, challan 123/).first()).toBeVisible()
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download" }).click(),
  ])
  expect(await readFile(await download.path(), "utf8")).toContain("Payment code")
  expect(problems).toEqual([])
})
