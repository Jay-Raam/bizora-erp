import { readFileSync } from "node:fs"
import { expect, test, type Page } from "@playwright/test"
import { gstinCheckCharacter } from "../src/shared/india"
import { checkPage, signIn, watchForProblems } from "./helpers"

/** Erode Weavers, from the sample data. */
const VENDOR = `33AABCE2345Q1Z${gstinCheckCharacter("33AABCE2345Q1Z")}`
const BASE = "/o/meenakshi-textiles/b"
const REPORTS = [
  "profitAndLoss",
  "balanceSheet",
  "cashFlow",
  "generalLedger",
  "dayBook",
  "salesByCustomer",
  "salesByItem",
  "salesByPerson",
  "receivablesAgeing",
  "purchasesByVendor",
  "purchasesByItem",
  "payablesAgeing",
  "openOrders",
  "stockSummary",
  "reorder",
  "slowMoving",
]

async function picture(page: Page, name: string) {
  if (!process.env.PICTURES) return
  const path = `${process.env.PICTURES}/${test.info().project.name}-${name}.png`
  await page.screenshot({ path })
}

test("every report opens, fits and can be taken out", async ({ page }) => {
  const problems = watchForProblems(page)
  // Printing would open a window that nobody closes here.
  await page.addInitScript(() => {
    window.print = () => document.body.setAttribute("data-asked-to-print", "yes")
  })
  await signIn(page, "meena@example.com")
  await page.goto(`${BASE}/all/reports`)
  await expect(page.getByRole("link", { name: /Profit and loss/ })).toBeVisible()
  await checkPage(page)
  await picture(page, "reports")
  for (const report of REPORTS) {
    await page.goto(`${BASE}/all/reports/${report}`)
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
    await expect(page.locator('[data-slot="skeleton"]')).toHaveCount(0)
    await expect(page.getByText("This could not be loaded")).toBeHidden()
    await checkPage(page)
    await picture(page, report)
  }

  await page.goto(`${BASE}/all/reports/profitAndLoss?view=branches`)
  for (const branch of ["Chennai", "Madurai", "Bengaluru", "Total"])
    await expect(page.getByRole("columnheader", { name: branch })).toBeVisible()
  await expect(page.getByRole("cell", { name: "Net profit" })).toBeVisible()
  await picture(page, "branches")

  await page.getByRole("button", { name: "Export" }).click()
  const waiting = page.waitForEvent("download")
  await page.getByRole("menuitem", { name: "CSV file" }).click()
  const file = await waiting
  expect(file.suggestedFilename()).toMatch(/^profit-and-loss-.*\.csv$/)
  const content = readFileSync(await file.path(), "utf8")
  expect(content.split("\r\n")[0]).toBe("\uFEFFAccount,Chennai,Bengaluru,Madurai,Total")
  expect(content).toMatch(/Rent,.*\d/)

  await page.getByRole("button", { name: "Export" }).click()
  await page.getByRole("menuitem", { name: "Print or save as PDF" }).click()
  await expect(page.locator("body")).toHaveAttribute("data-asked-to-print", "yes")
  await page.emulateMedia({ media: "print" })
  const paper = page.locator("[data-print-sheet]")
  await expect(paper.getByRole("heading", { name: "Profit and loss" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Export" })).toBeHidden()
  await picture(page, "paper")
  await page.emulateMedia({ media: "screen" })
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")))
  await expect(paper).toHaveCount(0)

  // A figure leads to the entries behind it, for the same days.
  await page.getByRole("link", { name: "Rent", exact: true }).click()
  await expect(page.getByLabel("From")).toHaveValue(/-04-01$/)
  expect(problems).toEqual([])
})

test("a list is taken out as it is filtered, and a statement for one customer", async ({
  page,
}) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  await page.goto(`${BASE}/chennai/sales/invoices`)
  await page.getByLabel("Search invoices").fill("Kerala Handlooms")
  await expect(page.getByText(/^1 to \d+ of \d+$/)).toBeVisible()
  await page.getByRole("button", { name: "Export" }).click()
  const waiting = page.waitForEvent("download")
  await page.getByRole("menuitem", { name: "CSV file" }).click()
  const content = readFileSync(await (await waiting).path(), "utf8")
  expect(content).toContain("85050")
  expect(content).not.toContain("Lakshmi Silks")

  await page.goto(`${BASE}/chennai/reports/customerStatement`)
  await expect(page.getByText("Choose a customer")).toBeVisible()
  await page.locator("#contact").fill("Bangalore")
  await page.getByRole("option", { name: /Bangalore Boutique/ }).click()
  await expect(page.getByRole("cell", { name: "Closing balance" })).toBeVisible()
  await expect(page.getByText("₹62,244.00").last()).toBeVisible()
  await checkPage(page)
  await picture(page, "statement")
  expect(problems).toEqual([])
})

test("GST returns show what is due and what has to be put right", async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  await page.goto(`${BASE}/chennai/gst`)
  await expect(page.getByRole("heading", { name: "33AAAAA0000A1Z9" })).toBeVisible()
  await checkPage(page)
  await picture(page, "gst")
  await page
    .getByRole("link", { name: /^GSTR-1 of November 2026/ })
    .first()
    .click()
  await expect(
    page.getByRole("heading", { name: "GSTR-1 of November 2026" })
  ).toBeVisible()
  await expect(page.getByRole("heading", { name: /^4\. To businesses/ })).toBeVisible()
  await checkPage(page)
  await picture(page, "gstr1")
  const waiting = page.waitForEvent("download")
  await page.getByRole("button", { name: "File for the portal" }).click()
  const file = JSON.parse(readFileSync(await (await waiting).path(), "utf8"))
  expect(file).toMatchObject({ gstin: "33AAAAA0000A1Z9", fp: "112026" })

  await page.getByRole("tab", { name: "GSTR-3B" }).click()
  await expect(page.getByRole("heading", { name: "3.1 Tax to pay" })).toBeVisible()
  await expect(page.getByText("File the GSTR-1 of November 2026 first.")).toBeVisible()
  await page.getByLabel("CGST (₹)").fill("1,000")
  await page.getByRole("button", { name: "Use this credit" }).click()
  await expect(page.getByRole("cell", { name: "₹1,000.00" }).first()).toBeVisible()
  await checkPage(page)
  await picture(page, "gstr3b")

  await page.goto(`${BASE}/chennai/gst/matching?gstin=33AAAAA0000A1Z9&month=2026-11`)
  await expect(page.getByLabel("GSTR-2B file (JSON)")).toBeVisible()
  if (test.info().project.name === "desktop")
    await expect(
      page.locator('[data-slot="sidebar-menu-sub-button"][data-active="true"]')
    ).toHaveText(["Match purchases"])
  const bill = {
    inum: "EW/2291",
    dt: "15-11-2026",
    txval: 159500,
    cgst: 3987.5,
    sgst: 3987.5,
    itcavl: "Y",
  }
  const report = {
    data: {
      gstin: "33AAAAA0000A1Z9",
      rtnprd: "112026",
      docdata: {
        b2b: [
          {
            ctin: VENDOR,
            trdnm: "Erode Weavers",
            inv: [bill, { ...bill, inum: "EW/9999" }],
          },
        ],
      },
    },
  }
  const upload = (name: string, content: string) =>
    page.getByLabel("GSTR-2B file (JSON)").setInputFiles({
      name,
      mimeType: "application/json",
      buffer: Buffer.from(content),
    })
  await upload("wrong.json", "hello")
  await expect(page.getByText("This is not a GSTR-2B JSON file")).toBeVisible()
  await upload("right.json", JSON.stringify(report))
  await expect(page.getByRole("tab", { name: /Not in our books/ })).toBeVisible()
  await expect(page.getByText("EW/9999")).toBeVisible()
  // The other one is the bill that was entered here.
  await expect(page.getByText("EW/2291")).toBeHidden()
  await page.getByRole("tab", { name: /^The same/ }).click()
  await expect(page.getByRole("link", { name: "EW/2291" })).toBeVisible()
  await checkPage(page)
  await picture(page, "matching")
  expect(problems).toEqual([])
})
