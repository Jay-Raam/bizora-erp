import { randomBytes } from "node:crypto"
import { readdirSync, readFileSync, rmSync } from "node:fs"
import path from "node:path"
import AxeBuilder from "@axe-core/playwright"
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test"
import { authenticatorCode } from "./authenticator"

export const PASSWORD = "sample-password-only"
const MAIL = path.resolve(".local/mail")

export const newEmail = (name: string) =>
  `${name}.${randomBytes(4).toString("hex")}@example.com`

/** Waits for an email to this address, returns the code in it, and removes it so it is read once. */
export async function readCode(email: string): Promise<string> {
  let code: string | undefined
  await expect
    .poll(
      () => {
        const names = readdirSync(MAIL).filter((name) => name.endsWith(`-${email}.txt`))
        for (const file of names.map((name) => path.join(MAIL, name))) {
          code = /^\d{6}$/m.exec(readFileSync(file, "utf8"))?.[0]
          if (!code) continue
          rmSync(file)
          return true
        }
        return false
      },
      // The background process sends it, and shares a slow machine with two browsers on GitHub.
      { timeout: 45_000 }
    )
    .toBe(true)
  return code!
}

/** The cookies of people who signed in before, for the other tests of this worker. */
const sessions = new Map<string, Awaited<ReturnType<BrowserContext["cookies"]>>>()

/**
 * Signs in with the password that every sample person has, once. Later it goes on with the same
 * session, because the app rightly stops anyone who signs in too often.
 */
export async function signIn(page: Page, email: string) {
  const known = sessions.get(email)
  if (known) {
    await page.context().addCookies(known)
    await page.goto("/organisations")
    return
  }
  await signInWithPassword(page, email)
  sessions.set(email, await page.context().cookies())
}

async function signInWithPassword(page: Page, email: string) {
  await page.goto("/login")
  await page.getByLabel("Email", { exact: true }).fill(email)
  await page.getByLabel("Password", { exact: true }).last().fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await page.waitForURL("**/organisations")
}

/** A person who was invited, or has an account for another reason. */
export async function register(page: Page, name: string, email: string) {
  await page.goto("/register?invited=1")
  await page.getByLabel("Your name").fill(name)
  await page.getByLabel("Work email").fill(email)
  await page.getByLabel("Password").fill(PASSWORD)
  await page.getByRole("button", { name: "Continue" }).click()
  await page.getByLabel("6-digit code").fill(await readCode(email))
  await page.waitForURL("**/organisations")
}

const ADMIN = {
  email: "admin@example.com",
  key: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
}
let adminSession: { cookies: Parameters<BrowserContext["addCookies"]>[0]; at: number }

/** A window of its own, signed in as the platform admin (scripts/seed-admin.ts). */
export async function openAsAdmin(browser: Browser): Promise<Page> {
  const context = await browser.newContext()
  const page = await context.newPage()
  // A sign-in older than this would be asked for the password again before an approval.
  if (adminSession && Date.now() - adminSession.at < 8 * 60_000) {
    await context.addCookies(adminSession.cookies)
    return page
  }
  await page.goto("/login")
  await page.getByLabel("Email", { exact: true }).fill(ADMIN.email)
  await page.getByLabel("Password", { exact: true }).last().fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  // Another test may have just used the code of these 30 seconds. Then the next one works.
  await expect(async () => {
    await page.getByLabel("6-digit code").fill(authenticatorCode(ADMIN.key))
    await page.waitForURL("**/organisations", { timeout: 5_000 })
  }).toPass({ intervals: [5_000, 10_000, 15_000], timeout: 80_000 })
  adminSession = { cookies: await context.cookies(), at: Date.now() }
  return page
}

/** The form for a new company, up to the message that it now waits. */
export async function registerCompany(
  page: Page,
  { name, email, company }: { name: string; email: string; company: string }
) {
  await page.goto("/register")
  await page.getByLabel("Your name").fill(name)
  await page.getByLabel("Work email").fill(email)
  await page.getByLabel("Password").fill(PASSWORD)
  await page.getByLabel("Organisation name").fill(company)
  await page.getByLabel("Street address").fill("12 North Street")
  await page.getByLabel("City").fill("Salem")
  await page.getByLabel("PIN code").fill("636001")
  await page.getByLabel("State", { exact: true }).click()
  // Typed, as with a keyboard: the state is far down the list.
  await page.getByRole("listbox").press("T")
  await page.keyboard.type("amil")
  await expect(page.getByRole("option", { name: "Tamil Nadu" })).toBeFocused()
  await page.keyboard.press("Enter")
  await page.getByLabel("Number of employees").click()
  await page.getByRole("option", { name: "11-50" }).click()
  await page.getByRole("button", { name: "Continue" }).click()
  await page.getByLabel("6-digit code").fill(await readCode(email))
  await expect(page.getByText("waiting for approval")).toBeVisible()
}

export async function approve(browser: Browser, company: string) {
  const admin = await openAsAdmin(browser)
  await admin.goto("/admin/requests")
  await admin.getByLabel("Search requests").fill(company)
  await admin.getByRole("link", { name: company }).first().click()
  await admin.getByRole("button", { name: "Approve" }).click()
  const dialog = admin.getByRole("dialog")
  await dialog.getByLabel("Remark").fill("Details checked")
  await dialog.getByRole("button", { name: "Approve" }).click()
  await expect(admin.getByText("Approved and emailed")).toBeVisible()
  await admin.context().close()
}

/**
 * Somebody who has an organisation already, and so may make more from inside the app. Ends on
 * the list of organisations, signed in.
 */
export async function becomeOwner(
  page: Page,
  browser: Browser,
  name: string,
  email: string
) {
  const company = `Start ${randomBytes(4).toString("hex")}`
  await registerCompany(page, { name, email, company })
  await approve(browser, company)
  await page.goto("/login")
  await page.getByLabel("Email", { exact: true }).fill(email)
  await page.getByLabel("Password", { exact: true }).last().fill(PASSWORD)
  await page.getByRole("button", { name: "Sign in", exact: true }).click()
  await page.waitForURL("**/organisations")
}

/** Sets up the authenticator app from the key on the page, as a person would by scanning. */
export async function setUpAuthenticator(page: Page) {
  await page.getByRole("button", { name: "Set up the app" }).click()
  const secret = (await page.locator(".select-all").innerText()).replaceAll(" ", "")
  await page.getByLabel("Code shown in the app").fill(authenticatorCode(secret))
  await page.getByRole("button", { name: "Turn on" }).click()
  await expect(page.getByText("Save your recovery codes")).toBeVisible()
  await page.getByRole("button", { name: "I have saved them" }).click()
  await page.waitForURL("**/organisations")
  return secret
}

/** The rules of WCAG 2.2, level AA, that a program can check. */
const ACCESSIBLE = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]

/** While something fades in, its colors are too weak for a moment. That is no mistake. */
async function endOfMovement(page: Page) {
  await page.evaluate(() => {
    const moving = document
      .getAnimations()
      .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity)
      .map((one) => one.finished.catch(() => undefined))
    const longEnough = new Promise((resolve) => setTimeout(resolve, 2_000))
    return Promise.race([Promise.all(moving), longEnough]).then(() => undefined)
  })
}

async function findMistakes(page: Page): Promise<string[]> {
  await endOfMovement(page)
  const { violations } = await new AxeBuilder({ page })
    .withTags(ACCESSIBLE)
    // Still an experiment of its makers. It calls the "3" in "Tuesday, November 3rd" a mistake.
    .disableRules("label-content-name-mismatch")
    .analyze()
  return violations.flatMap(({ id, nodes }) =>
    nodes
      .slice(0, 3)
      .map((node) => `${id}: ${node.target.join(" ")} | ${node.html.slice(0, 160)}`)
  )
}

/** Fails when the page is wider than the screen, or when some people could not use it. */
export async function checkPage(page: Page) {
  let mistakes = await findMistakes(page)
  // A message can start to fade away while it is being measured. A real mistake is still there.
  if (mistakes.length > 0) mistakes = await findMistakes(page)
  expect.soft(mistakes, `${page.url()} is hard to use for some people`).toEqual([])

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  )
  expect(overflow, `${page.url()} is too wide`).toBeLessThanOrEqual(0)
}

/** Collects crashes, blocked scripts and hydration errors, which all show up in the console. */
export function watchForProblems(page: Page): string[] {
  const problems: string[] = []
  page.on("pageerror", (error) => problems.push(error.message))
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("_next/hmr"))
      problems.push(message.text())
  })
  return problems
}
