import { beforeAll, describe, expect, it } from "vitest"
import { addMonths, todayInIndia } from "@/shared/dates"
import { periodLabel, quarterDueDate, quarterOf } from "@/shared/gst-returns/periods"
import { lineOf, openShop, SAVE, SUBMIT, type Shop } from "./trade"

const SET = `mutation($at: PlaceInput!, $gstin: String!, $quarterly: Boolean!) { setGstQuarterly(at: $at, gstin: $gstin, quarterly: $quarterly) }`
const CALENDAR = `query($at: PlaceInput!) { gstCalendar(at: $at) { gstin form month label quarterly dueOn filed { id } } }`
const RETURN = `query($at: PlaceInput!, $gstin: String!, $form: GstForm!, $month: String!) {
  gstReturn(at: $at, gstin: $gstin, form: $form, month: $month) { month label dueOn tables { title rows { cells } } filed { id } } }`
const FILE = `mutation($at: PlaceInput!, $gstin: String!, $form: GstForm!, $month: String!, $filedOn: Day!, $reference: String!) {
  markReturnFiled(at: $at, gstin: $gstin, form: $form, month: $month, filedOn: $filedOn, reference: $reference) }`
const UNDO = `mutation($at: PlaceInput!, $id: ID!, $reason: String!) { undoReturnFiled(at: $at, id: $id, reason: $reason) }`

type Entry = {
  gstin: string
  form: string
  month: string
  label: string
  quarterly: boolean
  dueOn: string
  filed: { id: string } | null
}

// The quarter that is wholly over.
const months = quarterOf(
  addMonths(`${quarterOf(todayInIndia().slice(0, 7))[0]}-01`, -1).slice(0, 7)
)
const [first, , last] = months
let shop: Shop
let gstin: string

const calendar = async () =>
  (await shop.owner.browser.do<Entry[]>(CALENDAR, { at: shop.at })).filter(
    (entry) => entry.gstin === gstin && entry.form === "GSTR1"
  )
const get = () =>
  shop.owner.browser.do<{
    month: string
    label: string
    dueOn: string
    tables: { title: string; rows: { cells: unknown[] }[] }[]
  }>(RETURN, { at: shop.at, gstin, form: "GSTR1", month: first })
const sellOn = async (date: string) => {
  const lines = [lineOf(shop.known.saree, 1, 200_000)]
  const id = await shop.owner.browser.do<string>(SAVE, {
    at: shop.at,
    kind: "invoice",
    values: shop.values(shop.known.customer, lines, { date, dueDate: date }),
  })
  return shop.owner.browser.send(SUBMIT, { at: shop.at, id })
}

beforeAll(async () => {
  shop = await openShop()
  await shop.buy(shop.known.saree, 20, 100_000, {
    date: `${first}-01`,
    dueDate: `${first}-01`,
  })
  await sellOn(`${first}-05`)
  await sellOn(`${last}-05`)
  const all = await shop.owner.browser.do<Entry[]>(CALENDAR, { at: shop.at })
  gstin = all.find((entry) => entry.gstin.startsWith("33"))!.gstin
})

describe("a GSTIN that files each quarter", () => {
  it("knows its quarters and days", () => {
    expect(quarterOf("2026-11")).toEqual(["2026-10", "2026-11", "2026-12"])
    expect(periodLabel("2026-12", true)).toBe("October to December 2026")
    expect(quarterDueDate("GSTR-1", "2026-12", "33")).toBe("2027-01-13")
    expect(quarterDueDate("GSTR-3B", "2026-12", "33")).toBe("2027-01-22")
    expect(quarterDueDate("GSTR-3B", "2026-12", "07")).toBe("2027-01-24")
  })

  it("has one return for the three months, and filing it locks them all", async () => {
    await shop.owner.browser.do(SET, { at: shop.at, gstin, quarterly: true })
    const entries = await calendar()
    expect(entries.every((entry) => entry.quarterly)).toBe(true)
    expect(entries.every((entry) => quarterOf(entry.month)[2] === entry.month)).toBe(true)

    const view = await get()
    expect(view).toMatchObject({ month: last, label: periodLabel(last, true) })
    const invoices = view.tables.find((table) => table.title.startsWith("4"))!
    expect(invoices.rows.filter((row) => row.cells[0] === "Lakshmi Stores")).toHaveLength(
      2
    )

    await shop.owner.browser.do(FILE, {
      at: shop.at,
      gstin,
      form: "GSTR1",
      month: last,
      filedOn: todayInIndia(),
      reference: "AA3300000000001",
    })
    // Nothing more goes into any of its months.
    expect((await sellOn(`${first}-20`)).error).toBeDefined()
    const filed = (await calendar()).find((entry) => entry.month === last)!.filed!
    await shop.owner.browser.do(UNDO, { at: shop.at, id: filed.id, reason: "Mistake" })
    expect((await sellOn(`${first}-21`)).error).toBeUndefined()
  })
})
