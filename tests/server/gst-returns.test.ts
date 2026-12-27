import { beforeAll, describe, expect, it } from "vitest"
import { addDays, addMonths, endOfMonth, startOfMonth } from "@/shared/dates"
import type { Report } from "@/shared/reports/report"
import { createOrganisation, forgetProof, join, superuser, TODAY } from "./browser"
import {
  CANCEL,
  gstin,
  lineOf,
  NOTE,
  openShop,
  SAVE,
  SUBMIT,
  TN_GSTIN,
  type Shop,
} from "./trade"

const firstDay = startOfMonth(addMonths(TODAY, -2))
const month = firstDay.slice(0, 7)
const lastDay = endOfMonth(firstDay)
const after = addDays(lastDay, 5)
const ARN = "AA3312260001234"

const RETURN = `query($at: PlaceInput!, $gstin: String!, $form: GstForm!, $month: String!, $opening: TaxesInput) {
  gstReturn(at: $at, gstin: $gstin, form: $form, month: $month, opening: $opening) {
    tables { title columns { label type } rows { kind cells link } } checks { level text } filed { id canUndo } openingKnown opening { igst cgst sgst } dueOn } }`
const FILE = `mutation($at: PlaceInput!, $gstin: String!, $form: GstForm!, $month: String!, $opening: TaxesInput, $filedOn: Day!, $reference: String!) {
  markReturnFiled(at: $at, gstin: $gstin, form: $form, month: $month, opening: $opening, filedOn: $filedOn, reference: $reference) }`
const UNDO = `mutation($at: PlaceInput!, $id: ID!, $reason: String!) { undoReturnFiled(at: $at, id: $id, reason: $reason) }`
const PORTAL = `mutation($at: PlaceInput!, $gstin: String!, $month: String!) { gstr1File(at: $at, gstin: $gstin, month: $month) }`
const CALENDAR = `query($at: PlaceInput!) { gstCalendar(at: $at) { gstin form month dueOn filed { reference } } }`
const REPORTS = `mutation($at: PlaceInput!, $gstin: String!, $month: String!, $reports: [VendorReportInput!]!, $isFirst: Boolean!) {
  saveVendorReports(at: $at, gstin: $gstin, month: $month, reports: $reports, isFirst: $isFirst) }`
const MATCH = `query($at: PlaceInput!, $gstin: String!, $month: String!) { purchaseMatch(at: $at, gstin: $gstin, month: $month) {
  hasFile documents { result number vendorSays { taxable tax } booksSay { taxable tax } claimable } } }`

type GstReturn = Report & {
  checks: { level: string; text: string }[]
  filed: { id: string; canUndo: boolean } | null
  openingKnown: boolean
  opening: { igst: number; cgst: number; sgst: number }
}

let shop: Shop
let invoice: string
let bill: string
beforeAll(async () => {
  shop = await openShop()
  const days = { date: firstDay, dueDate: lastDay }
  bill = (await shop.buy(shop.known.saree, 30, 100_000, days)).id
  invoice = (await shop.sell(shop.known.saree, 4, 200_000, days)).id
  await shop.issue(
    "invoice",
    shop.values(shop.known.farCustomer, [lineOf(shop.known.saree, 1, 300_000)], {
      ...days,
      placeOfSupply: "32",
    })
  )
  // Another branch under the same GSTIN belongs to the same return.
  await shop.issue(
    "invoice",
    shop.values(shop.known.customer, [lineOf(shop.known.stitching, 1, 40_000)], {
      ...days,
      branchId: shop.place.branchId("madurai"),
    })
  )
})

const args = (form: string, more: object = {}) => ({
  at: shop.at,
  gstin: TN_GSTIN,
  form,
  month,
  ...more,
})
const get = (form: string, more: object = {}) =>
  shop.owner.browser.do<GstReturn>(RETURN, args(form, more))
const file = (form: string, more: object = {}, person = shop.owner) =>
  person.browser.send(FILE, args(form, { filedOn: after, reference: ARN, ...more }))
const table = (view: Report, start: string) =>
  view.tables.find((entry) => entry.title.startsWith(start))!

describe("before filing", () => {
  it("brings all branches of a GSTIN together, and agrees with the books", async () => {
    const sales = await get("GSTR1")
    expect(sales.checks).toEqual([])
    // Four at ₹2,000 and one job of ₹400, each at 5%.
    expect(table(sales, "4.").rows.at(-1)!.cells.slice(6)).toEqual([
      840_000, 0, 21_000, 21_000,
    ])
    expect(table(sales, "7.").rows[0].cells).toEqual([
      "Kerala",
      "Other state",
      500,
      300_000,
      15_000,
      0,
      0,
    ])
    expect(table(sales, "13.").rows).toHaveLength(3)

    const summary = await get("GSTR3B")
    expect(table(summary, "3.1").rows[0].cells.slice(1)).toEqual([
      1_140_000, 15_000, 21_000, 21_000,
    ])
    const compared = table(summary, "Compared").rows
    expect(compared[1].cells.slice(1)).toEqual([0, 0, 0])
    expect(compared[3].cells.slice(1)).toEqual([0, 0, 0])
    // 75,000 of credit in each, less 21,000 of tax. CGST credit then pays the IGST.
    expect(table(summary, "To pay").rows.at(-1)!.cells.slice(1)).toEqual([
      0, 39_000, 54_000,
    ])
  })

  it("gives a file for the portal, and remembers it", async () => {
    const content = await shop.owner.browser.do<string>(PORTAL, {
      at: shop.at,
      gstin: TN_GSTIN,
      month,
    })
    const read = JSON.parse(content)
    expect(read).toMatchObject({
      gstin: TN_GSTIN,
      fp: month.slice(5) + month.slice(0, 4),
    })
    expect(read.b2b[0].inv).toHaveLength(2)
  })

  it("only shows returns to people who work in the whole organisation", async () => {
    const accountant = await join(shop.place, "Accountant", "chennai")
    expect((await accountant.browser.send(RETURN, args("GSTR1"))).error?.code).toBe(
      "NOT_ALLOWED"
    )
    const auditor = await join(shop.place, "Auditor")
    expect((await auditor.browser.send(RETURN, args("GSTR1"))).error).toBeUndefined()
    expect((await file("GSTR1", {}, auditor)).error?.code).toBe("NOT_ALLOWED")
    const stranger = await createOrganisation("Other")
    const reply = await stranger.owner.browser.send(RETURN, {
      ...args("GSTR1"),
      at: stranger.at,
    })
    expect(reply.error?.code).toBe("NOT_FOUND")
  })

  it("refuses to file too early, without a number, or in the wrong order", async () => {
    expect((await file("GSTR3B")).error?.message).toContain("File the GSTR-1")
    expect((await file("GSTR1", { reference: "x" })).error).toMatchObject({
      code: "INVALID",
      field: "reference",
    })
    expect((await file("GSTR1", { filedOn: lastDay })).error?.field).toBe("filedOn")
    expect(
      (await file("GSTR1", { month: TODAY.slice(0, 7), filedOn: TODAY })).error?.code
    ).toBeDefined()
    const old = await join(shop.place, "Admin")
    await forgetProof(old)
    expect((await file("GSTR1", {}, old)).error?.code).toBe("PROOF_REQUIRED")
  })

  it("stops a return with a line that has no HSN", async () => {
    const other = await openShop()
    await other.issue(
      "invoice",
      other.values(
        other.known.customer,
        [lineOf(null, 1, 5000, { description: "Delivery", gstRate: 1800 })],
        {
          date: firstDay,
        }
      )
    )
    const reply = await other.owner.browser.send(FILE, {
      ...args("GSTR1"),
      at: other.at,
      filedOn: after,
      reference: ARN,
    })
    expect(reply.error?.message).toContain("no HSN")
  })
})

describe("a filed month", () => {
  const days = { date: addDays(firstDay, 3), dueDate: lastDay }
  let draft: string

  it("lets an invoice either into the return or not, when both happen at once", async () => {
    const drafts = []
    for (let count = 0; count < 4; count++)
      drafts.push(
        await shop.owner.browser.do<string>(SAVE, {
          at: shop.at,
          kind: "invoice",
          values: shop.values(
            shop.known.customer,
            [lineOf(shop.known.stitching, 1, 10_000)],
            days
          ),
        })
      )
    draft = await shop.owner.browser.do<string>(SAVE, {
      at: shop.at,
      kind: "invoice",
      values: shop.values(
        shop.known.customer,
        [lineOf(shop.known.stitching, 1, 10_000)],
        days
      ),
    })
    const [filed] = await Promise.all([
      file("GSTR1"),
      ...drafts.map((id) => shop.owner.browser.send(SUBMIT, { at: shop.at, id })),
    ])
    expect(filed.error).toBeUndefined()
    let figures: Record<string, number> = {}
    let issued = 0
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select r.figures, (select sum(d.taxable)::text from documents d where d.org_id = r.org_id
           and d.kind = 'invoice' and d.status = 'open' and d.tax_period = r.period and d.seller ->> 'gstin' = r.gstin) as issued
         from gst_returns r join organisations o on o.id = r.org_id where o.slug = $1`,
        [shop.place.slug]
      )
      figures = rows[0].figures
      issued = Number(rows[0].issued)
    })
    // Every invoice of the month is in what was filed, and nothing came after.
    expect(figures.taxable).toBe(issued)
  })

  it("takes no more sales, and no cancelling", async () => {
    const late = await shop.owner.browser.send(SUBMIT, { at: shop.at, id: draft })
    expect(late.error).toMatchObject({ code: "CONFLICT", field: "date" })
    const cancel = await shop.owner.browser.send(CANCEL, { at: shop.at, id: invoice })
    expect(cancel.error?.message).toContain("Write a credit note")
    const [line] = (await shop.document(invoice)).lines
    const note = (date: string) =>
      shop.owner.browser.send(NOTE, {
        at: shop.at,
        sourceId: invoice,
        values: {
          date,
          reason: "Torn",
          returnsStock: true,
          lines: [{ lineId: line.id, quantity: 1000 }],
        },
      })
    expect((await note(lastDay)).error?.code).toBe("CONFLICT")
    expect((await note(TODAY)).error).toBeUndefined()
  })

  it("stays locked in the database itself", async () => {
    await superuser(async (client) => {
      await expect(
        client.query(`update documents set status = 'cancelled' where id = $1`, [invoice])
      ).rejects.toThrow(/is filed/)
    })
  })

  it("claims a late bill in the next open month", async () => {
    expect(
      (await file("GSTR3B", { opening: { igst: 0, cgst: 500, sgst: 0 } })).error
    ).toBeUndefined()
    const late = await shop.buy(shop.known.cloth, 1, 100_000, days)
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select tax_period from documents where id = $1`,
        [late.id]
      )
      expect(rows[0].tax_period).toBe(addMonths(firstDay, 1).slice(0, 7))
    })
    const next = await get("GSTR3B", { month: addMonths(firstDay, 1).slice(0, 7) })
    // The credit that was left comes along by itself.
    expect(next.openingKnown).toBe(true)
    expect(next.opening.sgst).toBeGreaterThan(0)
    expect(table(next, "4.").rows[1].cells.slice(1)).toEqual([0, 9_000, 9_000])
  })

  it("opens again only from the last return backwards", async () => {
    const [sales, summary] = [await get("GSTR1"), await get("GSTR3B")]
    expect(sales.filed!.canUndo).toBe(false)
    const undo = (id: string) =>
      shop.owner.browser.send(UNDO, { at: shop.at, id, reason: "Marked by mistake" })
    expect((await undo(sales.filed!.id)).error?.code).toBe("CONFLICT")
    expect((await undo(summary.filed!.id)).error).toBeUndefined()
    expect((await undo(summary.filed!.id)).error?.code).toBe("NOT_FOUND")
    expect((await undo(sales.filed!.id)).error).toBeUndefined()
    expect(
      (await shop.owner.browser.send(SUBMIT, { at: shop.at, id: draft })).error
    ).toBeUndefined()
    await shop.checkBooks()
  })

  it("shows the calendar for every GSTIN", async () => {
    const calendar = await shop.owner.browser.do<
      { gstin: string; form: string; month: string }[]
    >(CALENDAR, { at: shop.at })
    expect(new Set(calendar.map((entry) => entry.gstin)).size).toBe(2)
    expect(
      calendar.filter((entry) => entry.gstin === TN_GSTIN && entry.form === "GSTR1")
    ).toHaveLength(3)
  })
})

it("compares our bills with what the vendors reported", async () => {
  const { reference } = await shop.document(bill)
  const missing = await shop.buy(shop.known.saree, 1, 50_000, {
    date: firstDay,
    dueDate: lastDay,
  })
  const wrong = await shop.buy(shop.known.saree, 1, 60_000, {
    date: firstDay,
    dueDate: lastDay,
  })
  const wrongNumber = (await shop.document(wrong.id)).reference
  const report = (number: string, taxable: number, more: object = {}) => ({
    kind: "invoice",
    vendorGstin: gstin("33CCCCC2222C1Z"),
    vendorName: "Erode Mills",
    number,
    date: firstDay,
    taxable,
    cgst: taxable / 40,
    sgst: taxable / 40,
    igst: 0,
    claimable: true,
    ...more,
  })
  const send = (reports: object[], isFirst: boolean) =>
    shop.owner.browser.send(REPORTS, {
      at: shop.at,
      gstin: TN_GSTIN,
      month,
      reports,
      isFirst,
    })
  // Loading the file twice does not double it.
  await send([report("old", 1000)], true)
  await send([report(reference.toLowerCase().replace("-", " / 0"), 3_000_000)], true)
  await send(
    [report(wrongNumber, 80_000), report("UNKNOWN-9", 40_000, { claimable: false })],
    false
  )
  const { documents } = await shop.owner.browser.do<{
    documents: { result: string; number: string }[]
  }>(MATCH, {
    at: shop.at,
    gstin: TN_GSTIN,
    month,
  })
  const results = Object.fromEntries(
    documents.map((document) => [document.number, document.result])
  )
  expect(Object.values(results).filter((result) => result === "same")).toHaveLength(1)
  expect(results[wrongNumber]).toBe("different")
  expect(results["UNKNOWN-9"]).toBe("onlyVendor")
  expect(results[(await shop.document(missing.id)).reference]).toBe("onlyBooks")
  expect(results.old).toBeUndefined()

  const viewer = await join(shop.place, "Auditor")
  const refused = await viewer.browser.send(REPORTS, {
    at: shop.at,
    gstin: TN_GSTIN,
    month,
    reports: [],
    isFirst: true,
  })
  expect(refused.error?.code).toBe("NOT_ALLOWED")
})
