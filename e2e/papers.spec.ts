import { expect, test } from "@playwright/test"
import { checkPage, signIn, watchForProblems } from "./helpers"

/** A red dot, the smallest picture that shows whether it arrived. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC",
  "base64"
)
const FOODS = "/o/vaigai-foods/b/coimbatore"

test("the logo, payment details and terms of a company", async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  await page.goto(`${FOODS}/settings/papers`)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Papers and logo")
  await checkPage(page)

  await page.getByLabel("Choose a picture: Square logo").setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: PNG,
  })
  await expect(page.getByText("Square logo saved")).toBeVisible()
  await expect(page.getByRole("img", { name: "Square logo" })).toBeVisible()

  await page.getByLabel("Name of the account").fill("Vaigai Foods")
  await page.getByLabel("Bank", { exact: true }).fill("Sample Bank")
  // A new one each time, because both sizes of screen change the same company.
  await page.getByLabel("Account number").fill(String(Date.now()))
  await page.getByLabel("IFSC").fill("wrong")
  await page.getByRole("button", { name: "Save payment details" }).click()
  await expect(page.getByText("An IFSC has 11 characters")).toBeVisible()
  await page.getByLabel("IFSC").fill("SMPL0000123")
  await page.getByRole("button", { name: "Save payment details" }).click()
  await expect(
    page.getByText("Payment details saved").or(page.getByText("Confirm it's you")).first()
  ).toBeVisible()

  // The logo is in the list of companies too.
  await page.goto("/organisations")
  await expect(
    page.getByRole("link", { name: /Vaigai Foods/ }).locator("img")
  ).toBeVisible()
  await checkPage(page)
  expect(problems).toEqual([])
})
