import { beforeAll, describe, expect, it } from "vitest"
import { todayInIndia } from "@/shared/dates"
import { join } from "./browser"
import {
  CANCEL,
  contactValues,
  lineOf,
  openShop,
  SAVE,
  SAVE_CONTACT,
  type Shop,
} from "./trade"

const CONVERT = `mutation($at: PlaceInput!, $id: ID!, $to: DocumentKind) { convertDocument(at: $at, id: $id, to: $to) }`
const SUBMIT = `mutation($at: PlaceInput!, $id: ID!) { submitDocument(at: $at, id: $id) }`

let shop: Shop
const TODAY = todayInIndia()

beforeAll(async () => {
  shop = await openShop()
  await shop.buy(shop.known.saree, 20, 100_000)
})

describe("a sales order", () => {
  it("comes from a quote and becomes the invoice, and only the invoice counts", async () => {
    const lines = [lineOf(shop.known.saree, 3, 200_000)]
    const quote = await shop.issue("quote", shop.values(shop.known.customer, lines))
    const owes = await shop.balance("Receivables")

    const orderId = await shop.owner.browser.do<string>(CONVERT, {
      at: shop.at,
      id: quote.id,
      to: "salesOrder",
    })
    expect(await shop.owner.browser.do(SUBMIT, { at: shop.at, id: orderId })).toBe("open")
    const order = await shop.document(orderId)
    expect(order.number).toMatch(/^CHN\/\d{4}\/S0001$/)
    expect(order.source?.id).toBe(quote.id)
    expect((await shop.document(quote.id)).status).toBe("closed")
    expect(await shop.balance("Receivables")).toBe(owes)

    // One thing is made from each paper.
    const again = await shop.owner.browser.send(CONVERT, { at: shop.at, id: quote.id })
    expect(again.error?.code).toBe("CONFLICT")

    const invoiceId = await shop.owner.browser.do<string>(CONVERT, {
      at: shop.at,
      id: orderId,
    })
    await shop.owner.browser.do(SUBMIT, { at: shop.at, id: invoiceId })
    expect((await shop.document(orderId)).status).toBe("closed")
    expect(await shop.balance("Receivables")).toBe(owes + order.total)
  })

  it("cannot become a bill, and needs the right to write one", async () => {
    const lines = [lineOf(shop.known.saree, 1, 200_000)]
    const order = await shop.issue("salesOrder", shop.values(shop.known.customer, lines))
    const wrong = await shop.owner.browser.send(CONVERT, {
      at: shop.at,
      id: order.id,
      to: "bill",
    })
    expect(wrong.error?.code).toBe("CONFLICT")
    const reader = await join(shop.place, "Viewer", "chennai")
    const refused = await reader.browser.send(CONVERT, { at: shop.at, id: order.id })
    expect(refused.error?.code).toBe("NOT_ALLOWED")
  })
})

describe("a goods receipt", () => {
  const STOCK = `query($at: PlaceInput!) { items(at: $at, on: "${TODAY}") { rows { code stock } } }`
  const stock = async () =>
    (
      await shop.owner.browser.do<{ rows: { code: string; stock: number }[] }>(STOCK, {
        at: { ...shop.at, branch: "chennai" },
      })
    ).rows.find((row) => row.code === "SAREE")!.stock
  const waiting = async () => Math.abs(await shop.balance("Goods received, not billed"))
  const convert = (id: string, to: string) =>
    shop.owner.browser.do<string>(CONVERT, { at: shop.at, id, to })
  const save = (id: string, reference: string, lines: object[]) =>
    shop.owner.browser.send(SAVE, {
      at: shop.at,
      kind: "bill",
      id,
      values: shop.values(shop.known.vendor, lines, { reference }),
    })
  const submit = (id: string) => shop.owner.browser.send(SUBMIT, { at: shop.at, id })

  it("brings the goods in, and its bill only adds what is owed", async () => {
    const lines = [lineOf(shop.known.saree, 4, 100_000)]
    const order = await shop.issue("purchaseOrder", shop.values(shop.known.vendor, lines))
    const [before, inventory, payables] = [
      await stock(),
      await shop.balance("Inventory"),
      await shop.balance("Payables"),
    ]

    const receipt = await convert(order.id, "goodsReceipt")
    expect((await submit(receipt)).error).toBeUndefined()
    expect((await shop.document(receipt)).number).toMatch(/\/R0001$/)
    expect(await stock()).toBe(before + 4000)
    expect(await shop.balance("Inventory")).toBe(inventory + 400_000)
    expect(await waiting()).toBe(400_000)
    expect(await shop.balance("Payables")).toBe(payables)

    const bill = await convert(receipt, "bill")
    // Another quantity than what arrived is not the bill of this receipt.
    await save(bill, "SUP-1", [lineOf(shop.known.saree, 5, 100_000)])
    expect((await submit(bill)).error?.code).toBe("CONFLICT")
    // The vendor charges a little more than the order said.
    await save(bill, "SUP-1", [lineOf(shop.known.saree, 4, 101_000)])
    expect((await submit(bill)).error).toBeUndefined()
    expect(await stock()).toBe(before + 4000)
    expect(await waiting()).toBe(0)
    expect(await shop.balance("Inventory")).toBe(inventory + 400_000)
    expect((await shop.document(receipt)).status).toBe("closed")

    // Without the bill, the receipt waits again, and can then be taken back.
    await shop.owner.browser.do(CANCEL, { at: shop.at, id: bill })
    expect((await shop.document(receipt)).status).toBe("open")
    expect(await waiting()).toBe(400_000)
    expect(await stock()).toBe(before + 4000)
    await shop.owner.browser.do(CANCEL, { at: shop.at, id: receipt })
    expect(await stock()).toBe(before)
    expect(await waiting()).toBe(0)
  })

  it("holds counted goods only", async () => {
    const lines = [lineOf(shop.known.stitching, 1, 50_000)]
    const id = await shop.owner.browser.do<string>(SAVE, {
      at: shop.at,
      kind: "goodsReceipt",
      values: shop.values(shop.known.vendor, lines),
    })
    expect((await submit(id)).error?.code).toBe("INVALID")
  })
})

describe("buying under reverse charge", () => {
  const bill = async (contactId: string, reverseCharge: boolean) => {
    const lines = [lineOf(shop.known.stitching, 1, 100_000)]
    const { id } = await shop.issue(
      "bill",
      shop.values(contactId, lines, { reverseCharge })
    )
    const reply = await shop.owner.browser.do<{ selfNumber: string | null }>(
      `query($at: PlaceInput!, $id: ID!) { document(at: $at, id: $id) { selfNumber } }`,
      { at: shop.at, id }
    )
    return reply.selfNumber
  }

  it("numbers a self invoice only when the vendor has no GSTIN", async () => {
    const unregistered = await shop.owner.browser.do<string>(SAVE_CONTACT, {
      at: shop.at,
      values: contactValues("Local Tailor", { isCustomer: false, isVendor: true }),
    })
    expect(await bill(unregistered, true)).toMatch(/\/F0001$/)
    expect(await bill(unregistered, true)).toMatch(/\/F0002$/)
    expect(await bill(unregistered, false)).toBeNull()
    expect(await bill(shop.known.vendor, true)).toBeNull()
  })
})
