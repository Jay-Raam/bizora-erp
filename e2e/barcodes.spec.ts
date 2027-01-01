import { expect, test, type Page } from "@playwright/test"
import { checkPage, signIn, watchForProblems } from "./helpers"

const CHENNAI = "/o/meenakshi-textiles/b/chennai"
const field = (page: Page, name: string) => page.locator(`[id="${name}"]`)
const picture = async (page: Page, name: string) => {
  if (process.env.PICTURES)
    await page.screenshot({
      path: `${process.env.PICTURES}/${test.info().project.name}-${name}.png`,
    })
}

test("goods are scanned onto an invoice, and get labels", async ({ page }) => {
  // Most computers have no reader for the camera, so this one finds what the test holds up.
  await page.addInitScript(() => {
    const shown = window as unknown as { held: string; BarcodeDetector: unknown }
    shown.held = ""
    shown.BarcodeDetector = class {
      detect = async () => (shown.held ? [{ rawValue: shown.held }] : [])
    }
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement("canvas")
      canvas.getContext("2d")!.fillRect(0, 0, 300, 150)
      return canvas.captureStream(5)
    }
  })
  const problems = watchForProblems(page)
  const stamp = Date.now()
  const name = `Scarf ${stamp}`
  await signIn(page, "meena@example.com")
  await page.goto(`${CHENNAI}/stock/items`)
  await page.getByRole("button", { name: "Add item" }).click()
  await field(page, "name").fill(name)
  await field(page, "code").fill(`SC-${stamp}`)
  await field(page, "hsn").fill("6214")
  await page.getByRole("button", { name: "Make one" }).click()
  await expect(field(page, "barcode")).toHaveValue(/^2\d{12}$/)
  const barcode = await field(page, "barcode").inputValue()
  await field(page, "saleRate").fill("400")
  // A scanner ends with Enter, and the form stays open.
  await field(page, "barcode").press("Enter")
  await expect(field(page, "saleRate")).toHaveValue("400")
  await checkPage(page)
  await picture(page, "barcode-item")
  await page.getByRole("button", { name: "Add item" }).last().click()
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible()
  await expect(page.getByText(barcode).first()).toBeVisible()

  await page.getByRole("button", { name: "Print labels" }).click()
  await field(page, "label-count").fill("500")
  await expect(page.getByText("Enter 1 to 240.")).toBeVisible()
  await field(page, "label-count").fill("24")
  await checkPage(page)
  await picture(page, "labels")
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save PDF" }).click(),
  ])
  expect(download.suggestedFilename()).toBe(`Labels ${name}.pdf`)

  await page.goto(`${CHENNAI}/sales/invoices/new`)
  const scan = async (code: string) => {
    await page.getByLabel("Scan a barcode").pressSequentially(code)
    await page.getByLabel("Scan a barcode").press("Enter")
  }
  await scan(barcode)
  await expect(field(page, "rate-0")).toHaveValue("400.00")
  await expect(field(page, "quantity-0")).toHaveValue("1")
  // Two quick ones, before the first has its answer.
  await scan(barcode)
  await scan(barcode)
  await expect(field(page, "quantity-0")).toHaveValue("3")
  await expect(field(page, "quantity-1")).toHaveCount(0)
  await scan("NOT-THERE")
  await expect(page.getByText("No item has the barcode or code NOT-THERE.")).toBeVisible()
  await expect(page).toHaveURL(/invoices\/new/)
  await checkPage(page)
  await picture(page, "scan-invoice")

  await page.getByRole("button", { name: "Scan with the camera" }).click()
  const hold = (code: string) =>
    page.evaluate((held) => void Object.assign(window, { held }), code)
  await hold(barcode)
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByText(`${name}: 4 pcs`)).toBeVisible()
  // Held for longer, it is still the same piece.
  await page.waitForTimeout(1_500)
  await expect(dialog.getByText(`${name}: 4 pcs`)).toBeVisible()
  await checkPage(page)
  await picture(page, "scan-camera")
  await hold("")
  await page.keyboard.press("Escape")
  await expect(field(page, "quantity-0")).toHaveValue("4")

  await page.goto(`${CHENNAI}/stock/transfers/new`)
  await scan(barcode)
  await scan(barcode)
  await expect(page.getByLabel("Quantity")).toHaveValue("2")
  await page.goto(`${CHENNAI}/stock/adjustments/new`)
  await scan(barcode)
  await expect(page.getByLabel("Quantity")).toHaveValue("1")
  await checkPage(page)
  expect(problems).toEqual([])
})
