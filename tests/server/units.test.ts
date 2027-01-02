import { beforeAll, describe, expect, it } from "vitest"
import { TODAY } from "./browser"
import {
  CANCEL,
  CONVERT,
  itemValues,
  lineOf,
  NOTE,
  openShop,
  SAVE,
  SAVE_ITEM,
  SUBMIT,
  type Shop,
} from "./trade"

const TO = `mutation($at: PlaceInput!, $id: ID!, $to: DocumentKind) { convertDocument(at: $at, id: $id, to: $to) }`
const LINES = `query($at: PlaceInput!, $id: ID!) { document(at: $at, id: $id) { status taxable lines { id quantity unit perUnit pieces rate left taxable } } }`
const STOCK = `query($at: PlaceInput!, $id: ID!) { item(at: $at, id: $id) { packUnit packSize branches { quantity value } } }`
const EDIT = `mutation($at: PlaceInput!, $id: ID!, $values: DocumentInput!) { editDocument(at: $at, id: $id, values: $values) }`
const REPORT = `query($at: PlaceInput!, $request: ReportInput!) { report(at: $at, request: $request) { tables { rows { cells link } } } }`
type Line = {
  id: string
  quantity: number
  unit: string
  perUnit: number
  pieces: string
  rate: number
  left: number
  taxable: number
}

let shop: Shop
let count = 0
beforeAll(async () => {
  shop = await openShop()
})
const send = (query: string, more: object) =>
  shop.owner.browser.send(query, { at: shop.at, ...more })
const BOX = { packUnit: "box", packSize: 12_000 }
/** Counted in pieces, and comes in boxes of 12. */
const boxed = async (more: object = BOX) =>
  (await send(SAVE_ITEM, { values: itemValues(`BOX${++count}`, more) })).data!
    .saveItem as string
const boxes = (id: string, quantity: number, rate: number, more: object = {}) =>
  lineOf(id, quantity, rate, { unit: "box", ...more })
const buy = (lines: object[], more: object = {}) =>
  shop.issue("bill", shop.values(shop.known.vendor, lines, more))
const sell = (lines: object[]) =>
  shop.issue("invoice", shop.values(shop.known.customer, lines))
const read = async (id: string) =>
  shop.owner.browser.do<{ status: string; taxable: number; lines: Line[] }>(LINES, {
    at: shop.at,
    id,
  })
/** Pieces on the shelf, and what they cost. */
const shelf = async (id: string) => {
  const { branches } = await shop.owner.browser.do<{
    branches: { quantity: number; value: number }[]
  }>(STOCK, { at: shop.at, id })
  return [branches[0]?.quantity / 1000, branches[0]?.value]
}

describe("an item that comes in boxes", () => {
  it("is bought in boxes and sold in pieces, at what a piece cost", async () => {
    const id = await boxed()
    const bill = await buy([boxes(id, 10, 120_000)])
    // The vendor's bill says 10 boxes, and the shelf has 120 pieces.
    const { lines, taxable } = await read(bill.id)
    expect(taxable).toBe(1_200_000)
    expect(lines[0]).toMatchObject({
      quantity: 10_000,
      unit: "box",
      perUnit: 12_000,
      pieces: "120 pcs",
    })
    expect(await shelf(id)).toEqual([120, 1_200_000])
    const invoice = await sell([lineOf(id, 5, 15_000), boxes(id, 2, 170_000)])
    expect((await read(invoice.id)).taxable).toBe(5 * 15_000 + 2 * 170_000)
    expect(await shelf(id)).toEqual([91, 910_000])
    await send(CANCEL, { id: invoice.id })
    expect(await shelf(id)).toEqual([120, 1_200_000])
  })

  it("is sold no further than the pieces go", async () => {
    const id = await boxed()
    await buy([boxes(id, 2, 120_000)])
    const draft = await send(SAVE, {
      kind: "invoice",
      values: shop.values(shop.known.customer, [boxes(id, 3, 200_000)]),
    })
    const refused = await send(SUBMIT, { id: draft.data!.saveDocument })
    expect(refused.error?.code).toBe("CONFLICT")
    expect(refused.error?.message).toContain("needs 36, and 24 are there")
  })

  it("comes back in the unit of its invoice", async () => {
    const id = await boxed()
    await buy([boxes(id, 3, 120_000)])
    const invoice = await sell([boxes(id, 3, 200_000)])
    const [line] = (await read(invoice.id)).lines
    const note = await send(NOTE, {
      sourceId: invoice.id,
      values: {
        date: TODAY,
        reason: "One box was wet",
        returnsStock: true,
        lines: [{ lineId: line.id, quantity: 1_000 }],
      },
    })
    expect(note.error).toBeUndefined()
    expect(await shelf(id)).toEqual([12, 120_000])
    const { id: noteId } = note.data!.createNote as { id: string }
    expect((await read(noteId)).lines[0]).toMatchObject({ unit: "box", pieces: "12 pcs" })
  })

  it("keeps the size of its papers when the item comes in another one", async () => {
    const id = await boxed()
    const code = `BOX${count}`
    const values = shop.values(shop.known.vendor, [boxes(id, 2, 120_000)])
    const bill = await shop.issue("bill", values)
    await send(SAVE_ITEM, { id, values: itemValues(code, { ...BOX, packSize: 10_000 }) })
    // Only the rate is corrected, so the old boxes still hold 12.
    const edited = await send(EDIT, {
      id: bill.id,
      values: { ...values, lines: [boxes(id, 2, 132_000)] },
    })
    expect(edited.error).toBeUndefined()
    expect(await shelf(id)).toEqual([24, 264_000])
    await buy([boxes(id, 1, 110_000)])
    expect(await shelf(id)).toEqual([34, 374_000])
    await send(CANCEL, { id: bill.id })
    expect((await shelf(id))[0]).toBe(10)
  })

  it("has only its own units, and keeps them when they are left out", async () => {
    const plain = await boxed({})
    const wrong = await send(SAVE, {
      kind: "bill",
      values: shop.values(shop.known.vendor, [boxes(plain, 1, 100)]),
    })
    expect(wrong.error?.code).toBe("INVALID")
    const id = await boxed()
    const code = `BOX${count}`
    const unitsOf = async () => {
      const item = await shop.owner.browser.do<{ packUnit: string; packSize: number }>(
        STOCK,
        { at: shop.at, id }
      )
      return [item.packUnit, item.packSize]
    }
    await send(SAVE_ITEM, { id, values: itemValues(code) })
    expect(await unitsOf()).toEqual(["box", 12_000])
    await send(SAVE_ITEM, { id, values: itemValues(code, { packUnit: "" }) })
    expect(await unitsOf()).toEqual(["", null])
    for (const bad of [{ packUnit: "box" }, { packUnit: "pcs", packSize: 2_000 }])
      expect(
        (await send(SAVE_ITEM, { values: itemValues(`BAD${++count}`, bad) })).error?.code
      ).toBe("INVALID")
  })
})

describe("boxes on their way", () => {
  const order = async (id: string, quantity: number) =>
    shop.issue(
      "salesOrder",
      shop.values(shop.known.customer, [boxes(id, quantity, 120_000)])
    )
  const challan = async (orderId: string, lines: object[]) => {
    const id = (await send(TO, { id: orderId, to: "deliveryChallan" })).data!
      .convertDocument as string
    await send(SAVE, {
      id,
      kind: "deliveryChallan",
      values: shop.values(shop.known.customer, lines),
    })
    expect((await send(SUBMIT, { id })).error).toBeUndefined()
    return id
  }

  it("leave an order in whole boxes, or in pieces when one was opened", async () => {
    const id = await boxed()
    await buy([boxes(id, 20, 100_000)])
    const sale = await order(id, 10)
    await challan(sale.id, [boxes(id, 4, 120_000)])
    expect((await read(sale.id)).lines[0].left).toBe(6_000)
    const whole = (await send(TO, { id: sale.id, to: "invoice" })).data!
      .convertDocument as string
    expect((await read(whole)).lines[0]).toMatchObject({ quantity: 6_000, unit: "box" })
    // Five pieces go instead, so the rest is 67 pieces at the rate of a piece.
    await send(SAVE, {
      id: whole,
      kind: "invoice",
      values: shop.values(shop.known.customer, [lineOf(id, 5, 10_000)]),
    })
    await send(SUBMIT, { id: whole })
    const rest = (await send(TO, { id: sale.id, to: "invoice" })).data!
      .convertDocument as string
    expect((await read(rest)).lines[0]).toMatchObject({
      quantity: 67_000,
      unit: "pcs",
      rate: 10_000,
    })
    await send(SUBMIT, { id: rest })
    expect((await read(sale.id)).status).toBe("closed")
    expect((await shelf(id))[0]).toBe(120)
  })

  it("may be billed in pieces when they left in boxes", async () => {
    const id = await boxed()
    await buy([boxes(id, 2, 120_000)])
    const sent = await shop.issue(
      "deliveryChallan",
      shop.values(shop.known.customer, [boxes(id, 2, 200_000)])
    )
    const invoice = (await send(CONVERT, { id: sent.id })).data!.convertDocument as string
    await send(SAVE, {
      id: invoice,
      kind: "invoice",
      values: shop.values(shop.known.customer, [lineOf(id, 24, 17_000)]),
    })
    expect((await send(SUBMIT, { id: invoice })).error).toBeUndefined()
    expect(await shelf(id)).toEqual([0, 0])
  })
})

it("counts the pieces in the report of sales by item", async () => {
  const id = await boxed()
  await buy([boxes(id, 5, 120_000)])
  await sell([boxes(id, 2, 200_000), lineOf(id, 3, 18_000)])
  const { tables } = await shop.owner.browser.do<{
    tables: { rows: { cells: unknown[]; link: string | null }[] }[]
  }>(REPORT, {
    at: shop.at,
    request: { id: "salesByItem", from: TODAY, to: TODAY, view: "one" },
  })
  const row = tables[0].rows.find((one) => one.link?.endsWith(id))!
  expect(row.cells.slice(1, 4)).toEqual([27_000, "pcs", 454_000])
})
