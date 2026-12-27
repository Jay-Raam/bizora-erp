import { expect, test } from "@playwright/test"
import { checkPage, signIn, watchForProblems } from "./helpers"

const CHENNAI = "/o/meenakshi-textiles/b/chennai"

test("customers come in from Excel, and a wrong file is explained", async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  await page.goto(`${CHENNAI}/settings/import`)
  await expect(page.getByRole("heading", { level: 1, name: "Import data" })).toBeVisible()
  const file = page.getByLabel("Your file")
  const check = page.getByRole("button", { name: "Check the file" })

  await file.setInputFiles({
    name: "wrong.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Name;State\r\nNowhere Stores;Atlantis\r\n"),
  })
  await check.click()
  await expect(page.getByText("Nothing was saved")).toBeVisible()
  await expect(page.getByRole("cell", { name: "Choose a state." })).toBeVisible()
  await checkPage(page)
  if (process.env.PICTURES)
    await page.screenshot({
      path: `${process.env.PICTURES}/${test.info().project.name}-import-wrong.png`,
    })

  await file.setInputFiles("e2e/files/customers.xlsx")
  await expect(page.getByText("customers.xlsx: 2 rows.")).toBeVisible()
  await check.click()
  await expect(page.getByText("2 rows are ready")).toBeVisible()
  await checkPage(page)
  await page.getByRole("button", { name: "Bring them in" }).click()
  await expect(page.getByText("2 rows of customers brought in")).toBeVisible()

  await page.goto(`${CHENNAI}/sales/customers`)
  await page.getByRole("searchbox", { name: "Search customers" }).fill("Sheet Traders")
  await expect(
    page.getByText("Sheet Traders").filter({ visible: true }).first()
  ).toBeVisible()
  expect(problems).toEqual([])
})
