import { beforeAll, describe, expect, it } from "vitest"
import { createOrganisation, join, TODAY } from "./browser"
import { CANCEL, lineOf, openShop, SAVE, SUBMIT, type Shop } from "./trade"

const CONVERT = `mutation($at: PlaceInput!, $id: ID!, $to: DocumentKind) { convertDocument(at: $at, id: $id, to: $to) }`
const CLOSE = `mutation($at: PlaceInput!, $id: ID!) { closeDocument(at: $at, id: $id) }`
const DISCARD = `mutation($at: PlaceInput!, $id: ID!) { discardDocument(at: $at, id: $id) }`
const REPORT = `query($at: PlaceInput!, $request: ReportInput!) { report(at: $at, request: $request) { tables { rows { kind cells link } } } }`

let shop: Shop
beforeAll(async () => {
  shop = await openShop()
  await shop.buy(shop.known.saree, 500, 100_000)
})
const send = (query: string, more: object) =>
  shop.owner.browser.send(query, { at: shop.at, ...more })
const sarees = (count: number, rate = 200_000) => lineOf(shop.known.saree, count, rate)
const order = (lines: object[], kind = "salesOrder") =>
  shop.issue(
    kind,
    shop.values(kind === "salesOrder" ? shop.known.customer : shop.known.vendor, lines)
  )
const convert = async (id: string, to: string) => {
  const answer = await send(CONVERT, { id, to })
  if (answer.error) throw new Error(answer.error.code)
  return answer.data!.convertDocument as string
}
/** Makes the next paper of an order with these goods, and issues it. */
async function part(id: string, to: string, lines: object[]) {
  const draft = await convert(id, to)
  const isSale = to === "deliveryChallan" || to === "invoice"
  const saved = await send(SAVE, {
    id: draft,
    kind: to,
    values: shop.values(isSale ? shop.known.customer : shop.known.vendor, lines),
  })
  expect(saved.error).toBeUndefined()
  expect((await send(SUBMIT, { id: draft })).error).toBeUndefined()
  return draft
}
/** Its status, and what is left of each line. */
const state = async (id: string) => {
  const { status, lines } = await shop.document(id)
  return [status, ...lines.map((line) => line.left / 1000)]
}

describe("an order in parts", () => {
  it("stays open until everything went out, by challan and by invoice", async () => {
    const { id } = await order([sarees(100)])
    expect(await state(id)).toEqual(["open", 100])
    const first = await part(id, "deliveryChallan", [sarees(60)])
    expect(await state(id)).toEqual(["open", 40])

    // The next one starts with exactly what is left. A draft holds its goods already.
    const draft = await convert(id, "invoice")
    expect((await shop.document(draft)).lines.map((line) => line.quantity)).toEqual([
      40_000,
    ])
    expect(await state(id)).toEqual(["open", 0])
    expect((await send(CONVERT, { id, to: "deliveryChallan" })).error?.code).toBe(
      "CONFLICT"
    )
    expect((await send(DISCARD, { id: draft })).error).toBeUndefined()
    expect(await state(id)).toEqual(["open", 40])

    await part(id, "invoice", [sarees(15)])
    const last = await part(id, "deliveryChallan", [sarees(25)])
    expect(await state(id)).toEqual(["closed", 0])

    // A part that is taken back opens the order again.
    await send(CANCEL, { id: last })
    expect(await state(id)).toEqual(["open", 25])
    expect((await send(CANCEL, { id })).error?.code).toBe("CONFLICT")
    await send(CANCEL, { id: first })
    expect(await state(id)).toEqual(["open", 85])
  })

  it("can be closed by hand, and then stays closed", async () => {
    const { id } = await order([sarees(10)])
    const first = await part(id, "deliveryChallan", [sarees(4)])
    expect((await send(CLOSE, { id })).error).toBeUndefined()
    expect((await send(CONVERT, { id, to: "invoice" })).error?.code).toBe("CONFLICT")
    expect((await send(CANCEL, { id: first })).error).toBeUndefined()
    expect(await state(id)).toEqual(["closed", 10])
  })

  it("comes in and is billed in parts as well", async () => {
    const { id } = await order(
      [sarees(30, 90_000), lineOf(shop.known.cloth, 8, 50_000)],
      "purchaseOrder"
    )
    await part(id, "goodsReceipt", [
      sarees(10, 90_000),
      lineOf(shop.known.cloth, 8, 50_000),
    ])
    expect(await state(id)).toEqual(["open", 20, 0])
    const next = await convert(id, "goodsReceipt")
    // What came already is not offered again.
    expect((await shop.document(next)).lines.map((line) => line.quantity)).toEqual([
      20_000,
    ])
    await send(DISCARD, { id: next })
    await part(id, "bill", [sarees(25, 90_000)])
    // The vendor sent more than was ordered.
    expect(await state(id)).toEqual(["closed", 0, 0])
  })

  it("sends only counted goods with a challan, and the service waits for its invoice", async () => {
    const { id } = await order([sarees(2), lineOf(shop.known.stitching, 2, 50_000)])
    const challan = await convert(id, "deliveryChallan")
    expect((await shop.document(challan)).lines.length).toBe(1)
    expect((await send(SUBMIT, { id: challan })).error).toBeUndefined()
    expect(await state(id)).toEqual(["open", 0, 2])
    expect((await send(CONVERT, { id, to: "deliveryChallan" })).error?.code).toBe(
      "CONFLICT"
    )
    const invoice = await convert(id, "invoice")
    expect((await send(SUBMIT, { id: invoice })).error).toBeUndefined()
    expect(await state(id)).toEqual(["closed", 0, 0])
  })

  it("is not sent twice when two people press at the same moment", async () => {
    const { id } = await order([sarees(5)])
    const both = await Promise.all([
      send(CONVERT, { id, to: "deliveryChallan" }),
      send(CONVERT, { id, to: "invoice" }),
    ])
    expect(both.filter((answer) => answer.error).length).toBe(1)
  })

  it("is for people with the right, in their own organisation", async () => {
    const { id } = await order([sarees(5)])
    await part(id, "deliveryChallan", [sarees(1)])
    const viewer = await join(shop.place, "Viewer", "chennai")
    const refused = await viewer.browser.send(CONVERT, { at: shop.at, id, to: "invoice" })
    expect(refused.error?.code).toBe("NOT_ALLOWED")
    const other = await createOrganisation("Order Strangers")
    const strange = await other.owner.browser.send(CONVERT, { at: other.at, id })
    expect(strange.error?.code).toBe("NOT_FOUND")
  })
})

it("leaves a quote as it was: one paper is made from it", async () => {
  const quote = await shop.issue("quote", shop.values(shop.known.customer, [sarees(10)]))
  const invoice = await convert(quote.id, "invoice")
  await send(SAVE, {
    id: invoice,
    kind: "invoice",
    values: shop.values(shop.known.customer, [sarees(3)]),
  })
  await send(SUBMIT, { id: invoice })
  expect((await shop.document(quote.id)).status).toBe("closed")
  expect((await send(CONVERT, { id: quote.id })).error?.code).toBe("CONFLICT")
})

it("says in the report what is still to send and to come", async () => {
  const rowOf = async (report: string, id: string) => {
    const { tables } = await shop.owner.browser.do<{
      tables: { rows: { cells: unknown[]; link: string | null }[] }[]
    }>(REPORT, {
      at: shop.at,
      request: { id: report, from: TODAY, to: TODAY, view: "one" },
    })
    return tables[0].rows.find((row) => row.link?.endsWith(id))?.cells.slice(-2)
  }
  const sale = await order([sarees(10)])
  await part(sale.id, "deliveryChallan", [sarees(4)])
  // A draft is not sent yet.
  await convert(sale.id, "deliveryChallan")
  // ₹2,000 each, with 5% GST.
  expect(await rowOf("openSalesOrders", sale.id)).toEqual([2_100_000, 1_260_000])
  const purchase = await order([sarees(10)], "purchaseOrder")
  expect(await rowOf("openOrders", purchase.id)).toEqual([2_100_000, 2_100_000])
})
