import { randomInt } from "node:crypto"
import { expect, test, type Page } from "@playwright/test"
import { addDays, todayInIndia } from "../src/shared/dates"
import { checkPage, signIn, watchForProblems } from "./helpers"

const CHENNAI = "/o/meenakshi-textiles/b/chennai"
const day = (ago: number) => addDays(todayInIndia(), -ago).split("-").reverse().join("/")

/** A bank account of its own, so the desktop and phone tests can run together, and again. */
async function addBankAccount(page: Page): Promise<string> {
  const code = String(randomInt(100_000, 999_999))
  const name = `Test Bank ${code}`
  await page.goto(`${CHENNAI}/accounting/accounts`)
  await page.getByRole("button", { name: "Add account" }).click()
  const form = page.getByRole("dialog")
  await form.getByLabel("Code").fill(code)
  await form.getByLabel("Name").fill(name)
  await form.getByLabel("Type").click()
  await page.getByRole("option", { name: /asset/i }).click()
  await form.getByLabel("This is a bank or cash account, for payments").click()
  await form.getByRole("button", { name: "Add account" }).click()
  await expect(form).toBeHidden()
  return name
}

async function writeJournal(page: Page, memo: string, bank: string, amount: string) {
  await page.goto(`${CHENNAI}/accounting/journals/new`)
  await page.getByLabel("What is it for").fill(memo)
  for (const [line, name] of [bank, "Owner's capital"].entries()) {
    await page.locator(`#account-${line}`).fill(name)
    await page.getByRole("option", { name }).first().click()
  }
  await page.locator("#debit-0").fill(amount)
  await page.locator("#credit-1").fill(amount)
  await page.getByRole("button", { name: "Send journal" }).click()
  await expect(page.getByText("Posted", { exact: true })).toBeVisible()
}

async function picture(page: Page, name: string) {
  if (!process.env.PICTURES) return
  const path = `${process.env.PICTURES}/${test.info().project.name}-${name}.png`
  await page.screenshot({ path, fullPage: true })
}

const csv = (lines: string[]) => ({
  name: "statement.csv",
  mimeType: "text/csv",
  buffer: Buffer.from(
    ["Test Bank,,,,", "Date,Narration,Withdrawal Amt.,Deposit Amt.,Closing Balance"]
      .concat(lines)
      .join("\r\n")
  ),
})

test("a bank statement: loaded, matched, and written into the books", async ({
  page,
}) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  const bank = await addBankAccount(page)
  await writeJournal(page, `Deposit for ${bank}`, bank, "1,000")
  await writeJournal(page, `Two parts for ${bank}`, bank, "500")

  await page.goto(`${CHENNAI}/accounting/bank`)
  await page.getByLabel("Bank account").click()
  await page.getByRole("option", { name: bank }).click()
  await expect(page.getByText("No statement yet")).toBeVisible()
  await page.getByRole("button", { name: "Load statement" }).click()
  const file = page.getByLabel("Statement file (CSV)")
  const lines = [
    `${day(2)},CASH DEPOSIT,,"1,000.00","1,000.00"`,
    `${day(1)},PART ONE,,200.00,"1,200.00"`,
    `${day(1)},PART TWO,,300.00,"1,500.00"`,
    `${day(0)},SERVICE CHARGES,59.00,,"1,441.00"`,
  ]
  // A line was taken out, so the balances do not follow each other.
  await file.setInputFiles(csv(lines.filter((_, index) => index !== 1)))
  await expect(page.getByText(/does not follow from the line before it/)).toBeVisible()
  await checkPage(page)
  await file.setInputFiles(csv(lines))
  await expect(page.getByText("4 lines added")).toBeVisible()
  await expect(page.getByText(/the bank has ₹59.00 less than our books/)).toBeVisible()
  await checkPage(page)

  // The same file again changes nothing.
  await page.getByRole("button", { name: "Load statement" }).click()
  await file.setInputFiles(csv(lines))
  await expect(page.getByText("All of these lines were here already")).toBeVisible()

  await expect(page.getByText("Only one with this amount")).toBeVisible()
  await picture(page, "bank-suggestions")
  await page.getByRole("button", { name: "Match it" }).click()
  await expect(page.getByText("These belong together")).toBeHidden()

  // Two lines of the bank for one entry of the books.
  await page.getByRole("checkbox", { name: /PART ONE/ }).click()
  await page.getByRole("checkbox", { name: /PART TWO/ }).click()
  const booksTab = page.getByRole("tab", { name: "In our books" })
  if (await booksTab.isVisible()) await booksTab.click()
  const chosen = page.getByRole("region", { name: "What you chose" })
  await expect(chosen.getByText("₹500.00 apart")).toBeVisible()
  await expect(chosen.getByRole("button", { name: "Match" })).toBeDisabled()
  await page.getByRole("checkbox", { name: /Two parts for/ }).click()
  await expect(chosen.getByText("They agree")).toBeVisible()
  await checkPage(page)
  await picture(page, "bank-choosing")
  await chosen.getByRole("button", { name: "Match" }).click()
  await expect(chosen).toBeHidden()

  // What only the bank knew.
  const bankTab = page.getByRole("tab", { name: "At the bank" })
  if (await bankTab.isVisible()) await bankTab.click()
  await page.getByRole("checkbox", { name: /SERVICE CHARGES/ }).click()
  await page.getByRole("button", { name: "Write into the books" }).click()
  await page.getByLabel("What it was spent on").click()
  await page.getByRole("option", { name: "Bank charges" }).click()
  await checkPage(page)
  await page.getByRole("button", { name: "Write and match" }).click()
  await expect(page.getByText(/Everything is matched up to/)).toBeVisible()

  await page.getByRole("tab", { name: "Matched", exact: true }).click()
  const takeApart = page.getByRole("button", { name: "Take apart PART ONE; PART TWO" })
  await expect(takeApart).toBeVisible()
  await checkPage(page)
  await picture(page, "bank-matched")
  await takeApart.click()
  await expect(page.getByText(/but some lines are open/)).toBeVisible()

  await page.getByRole("button", { name: "Statements" }).click()
  await expect(page.getByText(/2 of 4 lines matched/)).toBeVisible()
  await checkPage(page)
  await page.keyboard.press("Escape")
  await page.getByRole("link", { name: "Print this" }).click()
  await expect(page.getByRole("heading", { name: "Bank reconciliation" })).toBeVisible()
  await expect(page.getByText(bank).first()).toBeVisible()
  await checkPage(page)
  expect(problems).toEqual([])
})
