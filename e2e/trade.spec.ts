import { readFileSync } from "node:fs"
import { expect, test, type Page } from "@playwright/test"
import { extractText, getDocumentProxy } from "unpdf"
import { checkPage, signIn, watchForProblems } from "./helpers"

const CHENNAI = "/o/meenakshi-textiles/b/chennai"

/** Its own names, because the desktop and phone tests run together on the same data. */
const unique = () => Date.now().toString(36) + Math.floor(Math.random() * 1000)

async function pick(page: Page, box: string, name: string) {
  await page.locator(`[id="${box}"]`).fill(name)
  await expect(page.getByRole("option", { name }).first()).toBeVisible()
  // What was typed is really searched for, and not only shown in a list of everything.
  await expect(page.getByRole("option").filter({ hasNotText: name })).toHaveCount(0)
  await page.getByRole("option", { name }).first().click()
}
async function choose(page: Page, label: string, option: string) {
  await page.getByLabel(label, { exact: true }).click()
  await page.getByRole("option", { name: option, exact: true }).click()
}
const field = (page: Page, name: string) => page.locator(`[id="${name}"]`)

async function addItem(page: Page, name: string, opening: string) {
  await page.goto(`${CHENNAI}/stock/items`)
  await page.getByRole("button", { name: "Add item" }).click()
  const form = page.getByRole("dialog")
  await form.getByLabel("Name").fill(name)
  await form.getByLabel("Code").fill(name.slice(-8))
  await form.getByLabel("HSN").fill("5208")
  await form.getByLabel("Selling rate").fill("1,000")
  await form.getByLabel("Buying rate").fill("600")
  await form.getByRole("button", { name: "Add item" }).click()
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible()

  await page.getByRole("link", { name: "Correct stock" }).click()
  await field(page, "reason").fill("Opening stock")
  await choose(page, "Account", "Owner's capital")
  await pick(page, "item-0", name)
  await choose(page, "Change", "Add")
  await field(page, "lines.0.quantity").fill(opening)
  await checkPage(page)
  await page.getByRole("button", { name: "Correct stock" }).click()
  await expect(page.getByRole("dialog").getByText(`+${opening} pcs`)).toBeVisible()
}

test("a sale: from the shelf to the bank, and part of it back", async ({ page }) => {
  const problems = watchForProblems(page)
  const [item, customer] = [`Test cloth ${unique()}`, `Kochi Shop ${unique()}`]
  await signIn(page, "meena@example.com")
  await addItem(page, item, "10")

  await page.goto(`${CHENNAI}/sales/customers`)
  await page.getByRole("button", { name: "Add customer" }).click()
  const form = page.getByRole("dialog")
  await form.getByLabel("Name").fill(customer)
  await choose(page, "State", "Kerala")
  await form.getByLabel("GSTIN").fill("33AAAAA0000A1ZZ")
  await form.getByRole("button", { name: "Add customer" }).click()
  await expect(form.getByText("This GSTIN has a typing mistake")).toBeVisible()
  await form.getByLabel("GSTIN").fill("")
  await choose(page, "State", "Kerala")
  await form.getByRole("button", { name: "Add customer" }).click()
  await expect(page.getByRole("heading", { level: 1, name: customer })).toBeVisible()
  await checkPage(page)

  // Another state, so the form shows IGST before anything is saved.
  await page.getByRole("link", { name: "New invoice" }).click()
  await expect(field(page, "contact")).toHaveValue(customer)
  await pick(page, "item-0", item)
  await expect(field(page, "rate-0")).toHaveValue("1000.00")
  await field(page, "quantity-0").fill("20")
  await expect(page.getByText("Only 10 pcs in stock")).toBeVisible()
  await field(page, "quantity-0").fill("4")
  await field(page, "discount-0").fill("10")
  await expect(page.getByText("IGST", { exact: true })).toBeVisible()
  await expect(page.getByLabel("Invoice total").getByText("₹3,780.00")).toBeVisible()
  await checkPage(page)
  // What is issued cannot be edited, so Enter in a box must not issue it.
  await field(page, "quantity-0").press("Enter")
  await expect(page.getByRole("heading", { level: 1, name: "New invoice" })).toBeVisible()
  // On a slow connection the next page takes a while. The button must not save a second one.
  const nextPage = /\/sales\/invoices\/[0-9a-f-]{36}/
  await page.route(nextPage, async (route) => {
    await new Promise((done) => setTimeout(done, 2_000))
    await route.continue()
  })
  const issue = page.getByRole("button", { name: "Issue invoice" })
  await issue.click()
  await expect(page.getByText("Invoice issued")).toBeVisible()
  await expect(issue).toBeDisabled()
  await expect(page.getByText(/^CHN\/\d{4}\/\d{4}, Chennai$/)).toBeVisible()
  await page.unroute(nextPage)
  await expect(page.getByText("Still to receive")).toBeVisible()
  await page.getByRole("link", { name: customer }).click()
  await expect(page.getByText("Owes us")).toBeVisible()
  await expect(page.getByText("₹3,780.00").first()).toBeVisible()
  await page.goBack()
  await expect(page.getByText("Still to receive")).toBeVisible()
  await checkPage(page)
  const invoice = page.url()

  // As a PDF, after the questions about what goes on it.
  await page.getByRole("button", { name: "Export PDF" }).click()
  const asking = page.getByRole("dialog")
  await asking.getByRole("switch", { name: "Payment details" }).setChecked(false)
  await asking.getByRole("switch", { name: "Signature" }).setChecked(false)
  await asking.getByRole("radio", { name: "Black and white" }).click()
  await checkPage(page)
  const saving = page.waitForEvent("download")
  await asking.getByRole("button", { name: "Save PDF" }).click()
  const paper = await saving
  expect(paper.suggestedFilename()).toMatch(/^Invoice CHN-\d{4}-\d{4}\.pdf$/)
  const { text } = await extractText(
    await getDocumentProxy(new Uint8Array(readFileSync(await paper.path()))),
    { mergePages: true }
  )
  expect(text).toContain("Tax invoice")
  expect(text).toContain("Three Thousand Seven Hundred Eighty Rupees Only")
  await expect(asking).toBeHidden()

  await page.getByRole("link", { name: "Record money received" }).click()
  await expect(field(page, "amount")).toHaveValue("3780.00")
  await checkPage(page)
  await page.getByRole("button", { name: "Record money received" }).click()
  await expect(page.getByRole("dialog").getByText("₹3,780.00").first()).toBeVisible()
  await page.goto(invoice)
  await expect(page.getByText("Paid", { exact: true })).toBeVisible()

  await page.getByRole("button", { name: "Credit note" }).click()
  await page.getByRole("dialog").getByLabel(new RegExp(item)).fill("5")
  await page.getByRole("dialog").getByLabel("Reason").fill("Wrong colour")
  await page.getByRole("button", { name: "Issue credit note" }).click()
  await expect(page.getByRole("dialog").getByText("Only 4 of")).toBeVisible()
  await page.getByRole("dialog").getByLabel(new RegExp(item)).fill("1")
  await page.getByRole("button", { name: "Issue credit note" }).click()
  await expect(page.getByText(/^CHN\/\d{4}\/C\d{4}, Chennai$/)).toBeVisible()
  await expect(page.getByText("Not used yet")).toBeVisible()
  await checkPage(page)

  // 10 on the shelf, 4 sold and 1 back.
  await page.goto(`${CHENNAI}/stock/items`)
  await page.getByLabel("Search items").fill(item)
  await page
    .getByRole("link", { name: new RegExp(item) })
    .first()
    .click()
  await expect(page.getByText("7 pcs").first()).toBeVisible()
  await checkPage(page)
  expect(problems).toEqual([])
})

test("a large bill waits for the manager, and goods go to another branch", async ({
  page,
  browser,
}) => {
  const problems = watchForProblems(page)
  const reference = `TB-${unique()}`
  await signIn(page, "karthik@example.com")
  await page.goto(`${CHENNAI}/purchases/bills/new`)
  await pick(page, "contact", "Erode Weavers")
  await field(page, "reference").fill(reference)
  await pick(page, "item-0", "Cotton saree, checked")
  await field(page, "quantity-0").fill("150")
  await expect(page.getByText("Everything stays within Tamil Nadu")).toBeVisible()
  await checkPage(page)
  await page.getByRole("button", { name: "Send for approval" }).click()
  await expect(page.getByText("In approval").first()).toBeVisible()
  const bill = page.url()

  const managerContext = await browser.newContext()
  const manager = await managerContext.newPage()
  await signIn(manager, "priya@example.com")
  await manager.goto(`${CHENNAI}/approvals`)
  await manager
    .getByRole("button", { name: new RegExp(reference) })
    .first()
    .click()
  await expect(manager.getByText(/Cotton saree, checked, 150 pcs/)).toBeVisible()
  await manager.getByLabel("Remark").fill("Checked")
  await manager.getByRole("button", { name: "Approve", exact: true }).click()
  await expect(manager.getByText("Approved").first()).toBeVisible()
  await managerContext.close()
  await page.goto(bill)
  await expect(page.getByText("Still to pay")).toBeVisible()
  await page.getByRole("link", { name: "Pay this bill" }).click()
  await expect(field(page, "amount")).not.toHaveValue("")
  await checkPage(page)

  const ownerContext = await browser.newContext()
  const owner = await ownerContext.newPage()
  await signIn(owner, "meena@example.com")
  await owner.goto(`${CHENNAI}/stock/transfers/new`)
  await choose(owner, "To", "Bengaluru")
  await expect(
    owner.getByText("different GSTINs, so this is a tax invoice")
  ).toBeVisible()
  await pick(owner, "item-0", "Cotton saree, checked")
  await field(owner, "lines.0.quantity").fill("2")
  await owner.getByRole("button", { name: "Send goods" }).click()
  await owner.getByRole("button", { name: "The goods have arrived" }).click()
  await owner.getByRole("button", { name: "Receive goods" }).click()
  await expect(owner.getByText("Arrived", { exact: true }).first()).toBeVisible()
  await owner.goto("/o/meenakshi-textiles/b/all/accounting/trial-balance")
  await expect(owner.getByText("Debits and credits are equal.")).toBeVisible()
  await ownerContext.close()
  expect(problems).toEqual([])
})

test("an issued bill is corrected, and what may not change is locked", async ({
  page,
}) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  await page.goto(`${CHENNAI}/purchases/bills/new`)
  await pick(page, "contact", "Surat Mills")
  await field(page, "reference").fill(`E-${unique()}`)
  await pick(page, "item-0", "Linen shirting")
  await field(page, "quantity-0").fill("10")
  await field(page, "rate-0").fill("300")
  await page.getByRole("button", { name: "Issue bill" }).click()
  await expect(page.getByText("Open", { exact: true })).toBeVisible()
  await expect(page.getByText("₹3,150.00").first()).toBeVisible()
  const number = await page
    .getByText(/CHN\/\d{4}\/B\d+/)
    .first()
    .textContent()

  await page.getByRole("link", { name: "Edit" }).click()
  await expect(page.getByRole("heading", { level: 1, name: "Edit bill" })).toBeVisible()
  for (const locked of ["contact", "date", "reverseCharge"])
    await expect(field(page, locked)).toBeDisabled()
  await expect(field(page, "dueDate")).toBeEnabled()
  await checkPage(page)
  await field(page, "rate-0").fill("320")
  await field(page, "notes").fill("Rate corrected")
  await page.getByRole("button", { name: "Save changes" }).click()
  await expect(page.getByText("Changes saved")).toBeVisible()
  await expect(page.getByText("₹3,360.00").first()).toBeVisible()
  await expect(page.getByText(number!).first()).toBeVisible()
  expect(problems).toEqual([])
})

test("a bill is sent back and then approved on its own page", async ({
  page,
  browser,
}) => {
  const problems = watchForProblems(page)
  await signIn(page, "karthik@example.com")
  await page.goto(`${CHENNAI}/purchases/bills/new`)
  await pick(page, "contact", "Erode Weavers")
  await field(page, "reference").fill(`AP-${unique()}`)
  await pick(page, "item-0", "Cotton saree, checked")
  await field(page, "quantity-0").fill("150")
  // Who has to approve is known before anything is saved.
  await expect(page.getByText("Needs approval:")).toBeVisible()
  await page.getByRole("button", { name: "Save draft" }).click()
  await expect(page.getByRole("heading", { name: "This needs approval" })).toBeVisible()
  await checkPage(page)
  await page.getByRole("button", { name: "Send for approval" }).click()
  const approval = page.getByRole("region", { name: "Approval" })
  await expect(approval.getByText("You asked for this")).toBeVisible()

  const managerContext = await browser.newContext(test.info().project.use)
  const manager = await managerContext.newPage()
  await signIn(manager, "priya@example.com")
  const decide = async (button: string, remark: string) => {
    await manager.goto(page.url())
    const there = manager.getByRole("region", { name: "Approval" })
    await there.getByRole("button", { name: button }).click()
    await expect(there.getByText(/Add a remark|Say why/)).toBeVisible()
    await there.getByLabel("Remark").fill(remark)
    await there.getByRole("button", { name: button }).click()
  }
  await decide("Reject", "The rate is too high")
  await expect(manager.getByText("Rejected", { exact: true }).first()).toBeVisible()
  await page.reload()
  await page.getByRole("button", { name: "Send for approval" }).click()
  await expect(approval.getByText("You asked for this")).toBeVisible()
  await decide("Approve", "Agreed by phone")
  await expect(manager.getByText("Still to pay")).toBeVisible()
  // Both rounds stay, with what was said.
  await manager.getByRole("button", { name: "Levels and history" }).click()
  await expect(manager.getByText(/The rate is too high/)).toBeVisible()
  await expect(manager.getByText(/Agreed by phone/)).toBeVisible()
  await checkPage(manager)
  await managerContext.close()
  expect(problems).toEqual([])
})

test("every trade screen opens and fits", async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  for (const screen of [
    "",
    "/sales/invoices",
    "/sales/quotes",
    "/sales/quotes/new",
    "/sales/orders",
    "/sales/orders/new",
    "/sales/counter",
    "/sales/repeating",
    "/purchases/repeating",
    "/sales/credit-notes",
    "/settings/import",
    "/settings/access-keys",
    "/sales/receipts",
    "/sales/receipts/new",
    "/sales/customers",
    "/purchases/bills",
    "/purchases/orders",
    "/purchases/orders/new",
    "/purchases/receipts",
    "/purchases/receipts/new",
    "/purchases/expenses",
    "/accounting/budgets",
    "/reports/budget",
    "/gst",
    "/sales/receipts",
    "/purchases/debit-notes",
    "/purchases/payments",
    "/purchases/vendors",
    "/stock/items",
    "/stock/price-lists",
    "/stock/batches",
    "/accounting/assets",
    "/stock/transfers",
    "/stock/transfers/new",
    "/stock/adjustments",
    "/stock/adjustments/new",
  ]) {
    await page.goto(`${CHENNAI}${screen}`)
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
    await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0)
    await expect(page.getByText("This could not be loaded"), screen).toBeHidden()
    await checkPage(page)
    if (process.env.PICTURES) {
      const name = `${test.info().project.name}${screen.replaceAll("/", "-") || "-home"}`
      await page.screenshot({ path: `${process.env.PICTURES}/${name}.png` })
    }
  }
  expect(problems).toEqual([])
})
