import { beforeAll, describe, expect, it } from "vitest"
import { todayInIndia } from "@/shared/dates"
import { createOrganisation, join } from "./browser"
import {
  CANCEL,
  contactValues,
  lineOf,
  NOTE,
  openShop,
  SAVE,
  SAVE_CONTACT,
  SUBMIT,
  type Shop,
} from "./trade"

const CONVERT = `mutation($at: PlaceInput!, $id: ID!, $to: DocumentKind) { convertDocument(at: $at, id: $id, to: $to) }`
const CLOSE = `mutation($at: PlaceInput!, $id: ID!) { closeDocument(at: $at, id: $id) }`
const STOCK = `query($at: PlaceInput!) { items(at: $at, on: "${todayInIndia()}") { rows { code stock } } }`
const SENT = "Goods sent, not invoiced"

let shop: Shop
beforeAll(async () => {
  shop = await openShop()
  // At two prices, so that the average is no round number.
  await shop.buy(shop.known.saree, 3, 100_000)
  await shop.buy(shop.known.saree, 4, 110_001)
})

const stock = async () =>
  (
    await shop.owner.browser.do<{ rows: { code: string; stock: number }[] }>(STOCK, {
      at: { ...shop.at, branch: "chennai" },
    })
  ).rows.find((row) => row.code === "SAREE")!.stock / 1000
const books = async () => ({
  stock: await stock(),
  inventory: await shop.balance("Inventory"),
  sent: await shop.balance(SENT),
  cost: await shop.balance("Cost of goods sold"),
  owes: await shop.balance("Receivables"),
})
const sarees = (count: number) => lineOf(shop.known.saree, count, 200_000)
const convert = (id: string, to: string) =>
  shop.owner.browser.do<string>(CONVERT, { at: shop.at, id, to })
const submit = (id: string) => shop.owner.browser.send(SUBMIT, { at: shop.at, id })
const cancel = (id: string) => shop.owner.browser.do(CANCEL, { at: shop.at, id })
const change = (id: string, lines: object[], contactId = shop.known.customer) =>
  shop.owner.browser.send(SAVE, {
    at: shop.at,
    kind: "invoice",
    id,
    values: shop.values(contactId, lines),
  })
const challan = (lines: object[], more: object = {}) =>
  shop.issue("deliveryChallan", shop.values(shop.known.customer, lines, more))

describe("a delivery challan", () => {
  it("takes the goods out, and its invoice only adds the sale", async () => {
    const order = await shop.issue(
      "salesOrder",
      shop.values(shop.known.customer, [sarees(2)])
    )
    const start = await books()
    const id = await convert(order.id, "deliveryChallan")
    expect((await submit(id)).error).toBeUndefined()
    const paper = await shop.document(id)
    expect(paper.number).toMatch(/^CHN\/\d{4}\/DC0001$/)
    expect((await shop.document(order.id)).status).toBe("closed")

    const sent = await books()
    const cost = sent.sent - start.sent
    expect(cost).toBeGreaterThan(200_000)
    expect(sent).toEqual({
      ...start,
      stock: start.stock - 2,
      inventory: start.inventory - cost,
      sent: start.sent + cost,
    })

    const invoice = await convert(id, "invoice")
    // Another quantity than what left is not the invoice of this challan.
    await change(invoice, [sarees(1)])
    expect((await submit(invoice)).error?.code).toBe("CONFLICT")
    // The same goods on two lines are, also with a service beside them.
    await change(invoice, [sarees(1), sarees(1), lineOf(shop.known.stitching, 1, 50_000)])
    expect((await submit(invoice)).error).toBeUndefined()
    const { total } = await shop.document(invoice)
    expect(await books()).toEqual({
      stock: start.stock - 2,
      inventory: start.inventory - cost,
      sent: start.sent,
      cost: start.cost + cost,
      owes: start.owes + total,
    })
    expect((await shop.document(id)).status).toBe("closed")

    // Without the invoice the challan waits again, and can then be taken back.
    await cancel(invoice)
    expect((await shop.document(id)).status).toBe("open")
    expect(await books()).toEqual(sent)
    await cancel(id)
    expect(await books()).toEqual(start)
  })

  it("gives the right cost to a credit note of its invoice", async () => {
    const start = await books()
    const { id } = await challan([sarees(3)])
    const invoice = await convert(id, "invoice")
    await change(invoice, [sarees(1), sarees(2)])
    await submit(invoice)
    const { lines } = await shop.document(invoice)
    for (const line of lines)
      await shop.owner.browser.do(NOTE, {
        at: shop.at,
        sourceId: invoice,
        values: {
          date: todayInIndia(),
          reason: "All came back",
          returnsStock: true,
          lines: [{ lineId: line.id, quantity: line.quantity }],
        },
      })
    // To the last paisa: the lines share the cost without a rest.
    expect(await books()).toEqual(start)
  })

  it("holds counted goods only, no more than there are, and is not closed by hand", async () => {
    const service = await shop.owner.browser.do<string>(SAVE, {
      at: shop.at,
      kind: "deliveryChallan",
      values: shop.values(shop.known.customer, [lineOf(shop.known.stitching, 1, 100)]),
    })
    expect((await submit(service)).error?.code).toBe("INVALID")
    const tooMany = await shop.owner.browser.do<string>(SAVE, {
      at: shop.at,
      kind: "deliveryChallan",
      values: shop.values(shop.known.customer, [sarees(1_000)]),
    })
    expect((await submit(tooMany)).error?.code).toBe("CONFLICT")
    const { id } = await challan([sarees(1)])
    const closed = await shop.owner.browser.send(CLOSE, { at: shop.at, id })
    expect(closed.error?.code).toBe("CONFLICT")
    await cancel(id)
  })

  it("keeps to the credit limit, before the goods are gone", async () => {
    const poor = await shop.owner.browser.do<string>(SAVE_CONTACT, {
      at: shop.at,
      values: contactValues("Little Shop", { creditLimit: 100_000 }),
    })
    const before = await stock()
    const id = await shop.owner.browser.do<string>(SAVE, {
      at: shop.at,
      kind: "deliveryChallan",
      values: shop.values(poor, [sarees(1)]),
    })
    expect((await submit(id)).error?.code).toBe("CONFLICT")
    expect(await stock()).toBe(before)
  })

  it("needs its own right, and stays inside the organisation", async () => {
    const { id } = await challan([sarees(1)])
    const viewer = await join(shop.place, "Viewer", "chennai")
    const values = shop.values(shop.known.customer, [sarees(1)])
    for (const [query, variables] of [
      [SAVE, { kind: "deliveryChallan", values }],
      [CONVERT, { id, to: "invoice" }],
      [CANCEL, { id }],
    ] as const)
      expect(
        (await viewer.browser.send(query, { at: shop.at, ...variables })).error?.code
      ).toBe("NOT_ALLOWED")
    const other = await createOrganisation("Other")
    expect(
      (await other.owner.browser.send(CANCEL, { at: other.at, id })).error?.code
    ).toBe("NOT_FOUND")
    await cancel(id)
  })
})
