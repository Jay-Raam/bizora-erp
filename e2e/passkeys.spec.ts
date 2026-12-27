import { expect, test, type Page } from "@playwright/test"
import { checkPage, signIn, watchForProblems } from "./helpers"

/**
 * Leaves the page before the cookies go: without them it sends itself to the sign-in page, which
 * would cut off the visit that the test makes.
 */
async function signOut(page: Page) {
  await page.goto("about:blank")
  await page.context().clearCookies()
  await page.goto("/login")
}

/** Chromium's own stand-in for a fingerprint reader, so the real sign-in runs end to end. */
test("a passkey is added, signs in, and is removed", async ({ page }) => {
  const problems = watchForProblems(page)
  const devtools = await page.context().newCDPSession(page)
  await devtools.send("WebAuthn.enable")
  await devtools.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  // Its own name, because the desktop and phone tests use the same person.
  const name = `Test device ${Date.now()}-${Math.floor(Math.random() * 1000)}`
  await signIn(page, "meena@example.com")

  await page.goto("/security")
  await page.getByLabel("Name of this device").fill(name)
  await page.getByRole("button", { name: "Add a passkey" }).click()
  await expect(page.getByText("Passkey added").first()).toBeVisible()
  await expect(page.getByText(name)).toBeVisible()
  await checkPage(page)

  await signOut(page)
  await page.getByRole("button", { name: "Sign in with a passkey" }).click()
  await page.waitForURL("**/organisations**")

  await page.goto("/security")
  const mine = page.getByRole("listitem").filter({ hasText: name })
  await expect(mine.getByText(/last used/)).toBeVisible()
  await mine.getByRole("button", { name: "Remove", exact: true }).click()
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click()
  await expect(mine).toHaveCount(0)

  // The device still holds it, and the app no longer takes it.
  await signOut(page)
  await page.getByRole("button", { name: "Sign in with a passkey" }).click()
  await expect(page.getByText("The passkey did not work. Try again.")).toBeVisible()
  expect(problems).toEqual([])
})

test("the app can be installed: its manifest and icons open for anybody", async ({
  request,
}) => {
  const response = await request.get("/manifest.webmanifest")
  expect(response.ok()).toBe(true)
  const manifest = await response.json()
  expect(manifest).toMatchObject({ name: "Bizora", display: "standalone" })
  for (const icon of manifest.icons)
    expect((await request.get(icon.src)).headers()["content-type"]).toBe("image/png")
})
