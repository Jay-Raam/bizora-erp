import { expect, test } from "@playwright/test"
import { checkPage, newEmail, readCode, register, watchForProblems } from "./helpers"

test("the password is changed after a code from the email", async ({ page }) => {
  const email = newEmail("forgetful")
  await register(page, "Meena Forgetful", email)
  await page.goto("/security")
  const problems = watchForProblems(page)
  // As if the person had signed in long ago. The answer of the server is tested in tests/server.
  let isLongAgo = true
  await page.route("**/api/graphql", async (route) => {
    if (!isLongAgo || !route.request().postData()?.includes('"next"'))
      return route.continue()
    isLongAgo = false
    await route.fulfill({
      json: {
        errors: [
          {
            message: "Confirm that it is you first.",
            extensions: { code: "PROOF_REQUIRED" },
          },
        ],
      },
    })
  })

  await page.getByRole("button", { name: "Change password" }).click()
  await page.getByLabel("New password", { exact: true }).fill("a fresh long password")
  await page.getByLabel("Confirm new password").fill("a fresh long password")
  await page.getByRole("button", { name: "Change password" }).click()
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByText("We sent it to your email")).toBeVisible()
  await expect(dialog.getByRole("button", { name: /Send again in/ })).toBeVisible()
  await checkPage(page)
  if (process.env.PICTURES)
    await page.screenshot({
      path: `${process.env.PICTURES}/${test.info().project.name}-password-code.png`,
    })

  // The other way is still there, and coming back does not need a second email.
  await dialog.getByRole("button", { name: "Use my password" }).click()
  await expect(dialog.getByLabel("Password")).toBeVisible()
  await dialog.getByRole("button", { name: "Email me a code instead" }).click()
  await expect(dialog.getByText("a short while ago")).toBeVisible()

  const code = await readCode(email)
  await dialog.getByLabel("6-digit code").fill(code === "000000" ? "111111" : "000000")
  await expect(dialog.getByText("That code is wrong")).toBeVisible()
  await dialog.getByLabel("6-digit code").fill(code)
  await expect(dialog).toBeHidden()
  await expect(page.getByText("Password changed")).toBeVisible()
  expect(problems).toEqual([])
})
