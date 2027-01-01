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

test("the rent comes again each month as a draft", async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  await page.goto(`${CHENNAI}/purchases/bills/new`)
  await field(page, "contact").fill("Surat Mills")
  await page.getByRole("option", { name: "Surat Mills" }).first().click()
  const reference = `RENT-${Date.now()}`
  await field(page, "reference").fill(reference)
  await page.getByRole("button", { name: "Add another cost" }).click()
  await page.getByRole("button", { name: "Remove line 1" }).click()
  await field(page, "description-0").fill("Shop rent")
  await field(page, "quantity-0").fill("1")
  await field(page, "rate-0").fill("12000")
  await page.getByRole("button", { name: "Issue bill" }).click()
  await expect(page.getByText("Open", { exact: true })).toBeVisible()
  const number = (await page
    .getByText(/CHN\/\d{4}\/B\d+/)
    .first()
    .textContent())!.match(/CHN\/\d{4}\/B\d+/)![0]

  await page.getByRole("button", { name: "Repeat" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByText("Repeat this bill")).toBeVisible()
  await expect(dialog.getByText(/Type the vendor's bill number/)).toBeVisible()
  // Today writes the first draft at once.
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
  await dialog.getByLabel("First draft on").fill(today)
  await checkPage(page)
  await picture(page, "repeat-bill")
  await dialog.getByRole("button", { name: "Start repeating" }).click()
  await expect(page.getByText(/Every month\. Next draft on/)).toBeVisible()
  await checkPage(page)

  await page.goto(`${CHENNAI}/purchases/repeating`)
  await expect(
    page.getByRole("heading", { level: 1, name: "Repeating bills" })
  ).toBeVisible()
  await page.getByRole("searchbox", { name: "Search repeating bills" }).fill(number)
  await expect(page.getByText("Running").filter({ visible: true })).toHaveCount(1)
  await checkPage(page)
  await picture(page, "repeating-bills")
  await page.getByText("Surat Mills").filter({ visible: true }).first().click()
  await page.getByRole("button", { name: "Stop" }).click()
  await page.getByRole("button", { name: "Stop repeating" }).click()
  await expect(page.getByRole("button", { name: "Repeat" })).toBeVisible()
  // The list of invoices is not this one.
  await page.goto(`${CHENNAI}/sales/repeating`)
  await expect(
    page.getByRole("heading", { level: 1, name: "Repeating invoices" })
  ).toBeVisible()
  await expect(page.getByText("Surat Mills")).toBeHidden()
  expect(problems).toEqual([])
})
