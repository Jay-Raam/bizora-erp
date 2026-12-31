import { expect, test } from "@playwright/test"
import { checkPage, signIn, watchForProblems } from "./helpers"

const CHENNAI = "/o/meenakshi-textiles/b/chennai"

test("an issued invoice is sent by email from its page", async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  await page.goto(`${CHENNAI}/sales/invoices`)
  await page
    .getByRole("link", { name: /CHN\/|Kochi Shop|Tailors|Handlooms|Boutique/ })
    .first()
    .click()
  await page.getByRole("button", { name: "Send", exact: true }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("Email to").fill("not an address")
  // Payment details and a signature may not be filled in on the sample data.
  for (const name of ["Payment details", "Signature"]) {
    const choice = dialog.getByRole("switch", { name })
    if ((await choice.isVisible()) && (await choice.isChecked())) await choice.click()
  }
  await dialog.getByRole("button", { name: "Send email" }).click()
  await expect(dialog.getByText("Enter a full email address.")).toBeVisible()
  await checkPage(page)
  if (process.env.PICTURES)
    await page.screenshot({
      path: `${process.env.PICTURES}/${test.info().project.name}-send.png`,
    })
  await dialog.getByLabel("Email to").fill("accounts@example.com")
  await dialog.getByRole("button", { name: "Send email" }).click()
  await expect(page.getByText("Sent to accounts@example.com")).toBeVisible()
  expect(problems).toEqual([])
})

/** A real PDF of one page with a line of text. */
function onePagePdf(text: string): Buffer {
  const stream = `BT /F1 24 Tf 40 700 Td (${text}) Tj ET`
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]
  let pdf = "%PDF-1.7\n"
  const starts = objects.map((body, index) => {
    const start = pdf.length
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
    return start
  })
  const table = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += starts.map((start) => `${String(start).padStart(10, "0")} 00000 n \n`).join("")
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${table}\n%%EOF`
  return Buffer.from(pdf)
}

/** A small photo: a dark square, eight dots wide. */
const PHOTO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR42mNQUFDAihiGlgQAcGgWQV1yY5sAAAAASUVORK5CYII=",
  "base64"
)

const BILLS = [
  {
    what: "PDF",
    name: "tea.pdf",
    mimeType: "application/pdf",
    buffer: onePagePdf("Tea shop bill"),
  },
  { what: "photo", name: "tea.png", mimeType: "image/png", buffer: PHOTO },
]

for (const { what, ...bill } of BILLS)
  test(`a ${what} of a bill is shown in the drawer and can be saved`, async ({
    page,
  }) => {
    const problems = watchForProblems(page)
    await signIn(page, "meena@example.com")
    await page.goto(`${CHENNAI}/purchases/expenses`)
    await page.getByRole("button", { name: "Record an expense" }).click()
    const dialog = page.getByRole("dialog")
    const details = `Tea ${what} ${Date.now()}-${Math.floor(Math.random() * 1000)}`
    const choose = async (label: string, option: string) => {
      await dialog.getByLabel(label, { exact: true }).click()
      await page.getByRole("option", { name: option, exact: true }).click()
    }
    await choose("What it was for", "Bank charges")
    await dialog.getByLabel("Amount (₹)").fill("40")
    await dialog.getByLabel("Details").fill(details)
    await choose("Paid from", "Cash")
    await dialog.getByLabel("Photo or PDF of the bill (optional)").setInputFiles(bill)
    await dialog.getByRole("button", { name: "Record it" }).click()
    await expect(dialog).toBeHidden()

    await page.getByRole("searchbox", { name: "Search expenses" }).fill(details)
    await page.getByText(details).filter({ visible: true }).first().click()
    const drawer = page.getByRole("dialog")
    const shown = drawer.getByRole("img", { name: "The bill" })
    // Really drawn, and not only a place for it.
    if (what === "PDF") await expect(shown.locator("canvas")).toBeVisible()
    else
      await expect
        .poll(() => shown.evaluate((image: HTMLImageElement) => image.naturalWidth))
        .toBe(8)
    await checkPage(page)
    if (process.env.PICTURES)
      await page.screenshot({
        path: `${process.env.PICTURES}/${test.info().project.name}-bill-${what}.png`,
      })
    const saved = page.waitForEvent("download")
    await drawer.getByRole("link", { name: "Download" }).click()
    expect((await saved).suggestedFilename()).toBe(bill.name)
    expect(problems).toEqual([])
  })

test("a file, a comment and a reminder stay with an invoice", async ({ page }) => {
  const problems = watchForProblems(page)
  await signIn(page, "meena@example.com")
  await page.goto(`${CHENNAI}/sales/invoices`)
  await page.getByRole("searchbox", { name: "Search invoices" }).fill("Kerala Handlooms")
  await page
    .getByRole("link", { name: /Kerala Handlooms/ })
    .first()
    .click()
  await expect(page.getByRole("heading", { name: "Comments" })).toBeVisible()

  const note = `Called them ${Date.now()}`
  await page.getByLabel("Only people of this organisation see it").fill(note)
  await page.getByRole("button", { name: "Add comment" }).click()
  await expect(page.getByRole("listitem").getByText(note)).toBeVisible()

  const name = `order ${Date.now()}.png`
  await page.getByLabel("Photo or PDF to keep with this").setInputFiles({
    name,
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64"
    ),
  })
  await expect(page.getByRole("button", { name: `Remove ${name}` })).toBeVisible()
  await page.getByRole("button", { name: `See ${name}` }).click()
  await expect(page.getByRole("dialog").getByRole("img", { name })).toBeVisible()
  await checkPage(page)
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: `Remove ${name}` }).click()
  await page.getByRole("button", { name: "Remove file" }).click()
  await expect(page.getByText("File removed")).toBeVisible()

  await page.getByRole("button", { name: "Remind" }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("Email").fill("kerala@example.com")
  await checkPage(page)
  await dialog.getByRole("button", { name: "Send reminder" }).click()
  await expect(page.getByText("Reminder sent")).toBeVisible()
  await expect(page.getByText(/to kerala@example\.com/).first()).toBeVisible()
  await checkPage(page)
  expect(problems).toEqual([])
})
