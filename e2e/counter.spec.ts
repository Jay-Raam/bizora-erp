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

test("a shop sells over the counter", async ({ page }) => {
  // Nobody is there to answer the print window of the browser.
  await page.addInitScript(() => {
    const shown = window as unknown as { printed: string }
    shown.printed = ""
    window.print = () => {
      shown.printed =
        document.querySelector("[data-print-sheet=receipt]")?.textContent ?? "nothing"
      window.dispatchEvent(new Event("afterprint"))
    }
  })
  const problems = watchForProblems(page)
  const stamp = Date.now()
  const name = `Hand towel ${stamp}`
  await signIn(page, "meena@example.com")
  await page.goto(`${CHENNAI}/stock/items`)
  await page.getByRole("button", { name: "Add item" }).click()
  await field(page, "name").fill(name)
  await field(page, "code").fill(`HT-${stamp}`)
  await field(page, "hsn").fill("6302")
  await page.getByRole("button", { name: "Make one" }).click()
  const barcode = await field(page, "barcode").inputValue()
  await field(page, "saleRate").fill("99.99")
  await page.getByRole("button", { name: "Add item" }).last().click()
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible()
  await page.goto(`${CHENNAI}/purchases/bills/new`)
  await pick(page, "contact", "Surat Mills")
  await field(page, "reference").fill(`HT-${stamp}`)
  await pick(page, "item-0", name)
  await field(page, "quantity-0").fill("20")
  await field(page, "rate-0").fill("60")
  await page.getByRole("button", { name: "Issue bill" }).click()
  await expect(page.getByText("Open", { exact: true })).toBeVisible()

  await page.goto(`${CHENNAI}/sales/counter`)
  await expect(field(page, "scan")).toBeFocused()
  const scan = async () => {
    await page.keyboard.type(barcode)
    await page.keyboard.press("Enter")
  }
  const finish = page.getByRole("button", { name: "Finish the sale" })
  await expect(finish).toBeDisabled()
  await scan()
  await scan()
  const quantity = page.getByLabel(`Quantity of ${name}`)
  await expect(quantity).toHaveValue("2")
  const panel = page.getByRole("complementary", { name: "To pay" })
  // ₹209.98 with GST.
  await expect(panel.getByText("₹210.00")).toBeVisible()
  await expect(panel.getByText(/rounded from ₹209\.98/)).toBeVisible()
  await field(page, "given").fill("200")
  await expect(panel.getByText("₹10.00 is missing.")).toBeVisible()
  await expect(finish).toBeDisabled()
  await panel.getByRole("button", { name: "₹500" }).click()
  await expect(panel.getByText("Give back ₹290.00")).toBeVisible()
  await checkPage(page)
  await picture(page, "counter")
  await finish.click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByText("Give back ₹290.00")).toBeVisible()
  await expect(dialog.getByTestId("receipt")).toContainText("Tax invoice")
  await expect(dialog.getByTestId("receipt")).toContainText("Cash given₹500.00")
  await expect(dialog.getByTestId("receipt")).not.toContainText("Walk-in")
  await checkPage(page)
  await picture(page, "counter-receipt")
  await dialog.getByRole("button", { name: "Print" }).click()
  const printed = () =>
    page.evaluate(() => (window as unknown as { printed: string }).printed)
  await expect.poll(printed).toContain(name)
  expect(await printed()).toContain("To pay₹210.00")
  await dialog.getByRole("button", { name: "Next customer" }).click()

  // The next one can be scanned at once. They look for their money, so another goes first.
  await expect(field(page, "scan")).toBeFocused()
  await scan()
  await expect(quantity).toHaveValue("1")
  await page.getByRole("button", { name: "Put aside" }).click()
  await expect(page.getByText("Scan the first thing.")).toBeVisible()
  await page.reload()
  await page.getByRole("button", { name: `Take back: ${name}` }).click()
  await page.getByRole("button", { name: `One more of ${name}` }).click()
  await expect(quantity).toHaveValue("2")
  await field(page, "counter-discount").fill("10")
  await panel.getByRole("button", { name: "UPI" }).click()
  await expect(panel.getByText("₹188.98")).toBeVisible()
  await checkPage(page)
  await picture(page, "counter-upi")
  await finish.click()
  await expect(dialog.getByText("₹188.98 by UPI")).toBeVisible()
  const number = /CHN\/\d{4}\/\d{4}/.exec(
    (await dialog.getByTestId("receipt").textContent())!
  )![0]
  await page.keyboard.press("Enter")
  await expect(dialog).toBeHidden()

  await page.getByRole("tab", { name: "Today" }).click()
  const sale = page.getByRole("listitem").filter({ hasText: number })
  await expect(sale).toBeVisible()
  await checkPage(page)
  await picture(page, "counter-day")
  await sale.getByRole("button", { name: "Cancel" }).click()
  await page.getByRole("button", { name: "Take it back" }).click()
  await expect(sale.getByText("Cancelled")).toBeVisible()
  expect(problems).toEqual([])
})
