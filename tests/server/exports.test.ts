import { beforeAll, describe, expect, it } from "vitest"
import { todayInIndia } from "@/shared/dates"
import { contactValues, lineOf, openShop, SAVE_CONTACT, type Shop } from "./trade"

const RETURN = `query($at: PlaceInput!, $gstin: String!, $form: GstForm!, $month: String!) {
  gstReturn(at: $at, gstin: $gstin, form: $form, month: $month) { tables { title rows { cells } } } }`
const PORTAL = `mutation($at: PlaceInput!, $gstin: String!, $month: String!) { gstr1File(at: $at, gstin: $gstin, month: $month) }`

type Tables = { tables: { title: string; rows: { cells: unknown[] }[] }[] }

const month = todayInIndia().slice(0, 7)
let shop: Shop
let gstin: string
let invoice: string

beforeAll(async () => {
  shop = await openShop()
  await shop.buy(shop.known.saree, 10, 100_000)
  const abroad = await shop.owner.browser.do<string>(SAVE_CONTACT, {
    at: shop.at,
    values: contactValues("Dubai Traders", { stateCode: "96" }),
  })
  const lines = [lineOf(shop.known.saree, 2, 200_000)]
  invoice = (
    await shop.issue("invoice", shop.values(abroad, lines, { placeOfSupply: "96" }))
  ).id
  // Of Chennai, which starts with the code of Tamil Nadu.
  const calendar = await shop.owner.browser.do<{ gstin: string }[]>(
    `query($at: PlaceInput!) { gstCalendar(at: $at) { gstin } }`,
    { at: shop.at }
  )
  gstin = calendar.find((entry) => entry.gstin.startsWith("33"))!.gstin
})

describe("a sale abroad", () => {
  it("is billed without tax", async () => {
    expect(await shop.document(invoice)).toMatchObject({
      total: 400_000,
      igst: 0,
      cgst: 0,
      placeOfSupply: "96",
    })
  })

  it("has its own place in both returns and in the portal's file", async () => {
    const get = (form: string) =>
      shop.owner.browser.do<Tables>(RETURN, { at: shop.at, gstin, form, month })
    const outward = await get("GSTR1")
    const exports = outward.tables.find((table) => table.title.startsWith("6A"))!
    expect(JSON.stringify(exports.rows)).toContain("Dubai Traders")
    const summary = await get("GSTR3B")
    const zero = summary.tables[0].rows.find((row) =>
      String(row.cells[0]).startsWith("(b)")
    )!
    expect(zero.cells[1]).toBe(400_000)

    const file = JSON.parse(
      await shop.owner.browser.do<string>(PORTAL, { at: shop.at, gstin, month })
    )
    expect(file.exp).toHaveLength(1)
    expect(file.exp[0]).toMatchObject({
      exp_typ: "WOPAY",
      inv: [{ val: 4000, itms: [{ txval: 4000, rt: 0 }] }],
    })
    expect(file.b2cl ?? []).toEqual([])
    expect(file.b2cs ?? []).toEqual([])
  })
})
