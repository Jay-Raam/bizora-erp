import { expect, test, type Page } from "@playwright/test"
import { checkPage, signIn, watchForProblems } from "./helpers"

const CHENNAI = "/o/meenakshi-textiles/b/chennai"
const picture = async (page: Page, name: string) => {
  if (process.env.PICTURES)
    await page.screenshot({
      path: `${process.env.PICTURES}/${test.info().project.name}-${name}.png`,
    })
}

test("a customer gets a credit limit, and their statement by email", async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  const name = `Ravi Traders ${Date.now()}`
  await page.goto(`${CHENNAI}/sales/customers`)
  await page.getByRole("button", { name: "Add customer" }).click()
  const sheet = page.getByRole("dialog")
  await sheet.getByLabel("Name").fill(name)
  await sheet.getByLabel("Email").fill("ravi@example.com")
  await sheet.getByLabel("Credit limit").fill("ten")
  await sheet.getByRole("button", { name: "Add customer" }).click()
  await expect(sheet.getByText("Enter an amount, or leave it empty.")).toBeVisible()
  await sheet.getByLabel("Credit limit").fill("50,000")
  await checkPage(page)
  await picture(page, "credit-limit")
  await sheet.getByRole("button", { name: "Add customer" }).click()
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible()
  await expect(page.getByText("₹50,000.00, ₹50,000.00 left")).toBeVisible()
  await checkPage(page)
  await picture(page, "customer")

  await page.getByRole("link", { name: "Statement" }).click()
  await expect(
    page.getByRole("heading", { level: 1, name: "Customer statement" })
  ).toBeVisible()
  await expect(
    page.getByText("Opening balance").filter({ visible: true }).first()
  ).toBeVisible()
  await page.getByRole("button", { name: "Send", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByLabel("Email to")).toHaveValue("ravi@example.com")
  await checkPage(page)
  await picture(page, "send-statement")
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Save PDF" }).click(),
  ])
  expect(download.suggestedFilename()).toContain(`Statement ${name}`)
  await dialog.getByLabel("Email to").fill("ravi")
  await dialog.getByRole("button", { name: "Send email" }).click()
  await expect(dialog.getByText("Enter a full email address.")).toBeVisible()
  await dialog.getByLabel("Email to").fill("ravi@example.com")
  await dialog.getByRole("button", { name: "Send email" }).click()
  await expect(page.getByText("Sent to ravi@example.com")).toBeVisible()
  expect(problems).toEqual([])
})
