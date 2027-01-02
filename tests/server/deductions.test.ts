import { beforeAll, describe, expect, it } from "vitest"
import { addDays } from "@/shared/dates"
import { createOrganisation, join, TODAY, type Person } from "./browser"
import {
  CANCEL,
  CANCEL_PAYMENT,
  contactValues,
  lineOf,
  openShop,
  PAY,
  SAVE_CONTACT,
  type Shop,
} from "./trade"

const DEDUCT = `mutation($at: PlaceInput!, $documentId: ID!, $values: DeductionInput!) { recordDeduction(at: $at, documentId: $documentId, values: $values) }`
const UNDO = `mutation($at: PlaceInput!, $id: ID!) { cancelDeduction(at: $at, id: $id) }`
const INVOICE = `query($at: PlaceInput!, $id: ID!) { document(at: $at, id: $id) { total settled lost settledBy { type linkId amount } } }`
const PAYMENT = `query($at: PlaceInput!, $id: ID!) { payment(at: $at, id: $id) { amount used tds usedFor { amount } } }`
const REPORT = `query($at: PlaceInput!, $request: ReportInput!) { report(at: $at, request: $request) { tables { rows { kind cells } } } }`
type Invoice = {
  total: number
  settled: number
  lost: boolean
  settledBy: { type: string; linkId: string; amount: number }[]
}

let shop: Shop
beforeAll(async () => {
  shop = await openShop()
})
const send = (query: string, more: object, person: Person = shop.owner) =>
  person.browser.send(query, { at: shop.at, ...more })
const customer = async () =>
  (await send(SAVE_CONTACT, { values: contactValues("Ravi Traders") })).data!
    .saveContact as string
/** ₹1,000 of stitching, and ₹1,050 with its GST. */
async function invoice(contactId: string, count = 1) {
  const { id } = await shop.issue(
    "invoice",
    shop.values(contactId, [lineOf(shop.known.stitching, count, 100_000)])
  )
  return id
}
const read = (id: string) => shop.owner.browser.do<Invoice>(INVOICE, { at: shop.at, id })
const receive = (
  contactId: string,
  amount: number,
  settles: object[],
  more: object = {}
) =>
  send(PAY, { kind: "received", values: shop.payment(contactId, amount, settles, more) })
const deduct = (documentId: string, more: object = {}, person?: Person) =>
  send(
    DEDUCT,
    {
      documentId,
      values: { kind: "tds", date: TODAY, amount: 10_000, note: "", ...more },
    },
    person
  )
const TDS = "TDS held back by customers"

describe("TDS that a customer held back", () => {
  it("closes the invoice together with the money", async () => {
    const contact = await customer()
    const id = await invoice(contact)
    const [bank, tds] = [await shop.balance("Bank"), await shop.balance(TDS)]
    const paid = await receive(contact, 95_000, [
      { documentId: id, amount: 95_000, tds: 10_000 },
    ])
    expect(paid.error).toBeUndefined()
    expect(await read(id)).toMatchObject({
      total: 105_000,
      settled: 105_000,
      lost: false,
      settledBy: [
        { type: "payment", amount: 95_000 },
        { type: "tds", amount: 10_000 },
      ],
    })
    expect((await shop.balance("Bank")) - bank).toBe(95_000)
    expect((await shop.balance(TDS)) - tds).toBe(10_000)

    // A cheque that bounced takes its TDS back too.
    const payment = (paid.data!.recordPayment as { id: string }).id
    expect(await shop.owner.browser.do(PAYMENT, { at: shop.at, id: payment })).toEqual({
      amount: 95_000,
      used: 95_000,
      tds: 10_000,
      usedFor: [{ amount: 95_000 }],
    })
    expect((await send(CANCEL_PAYMENT, { id: payment })).error).toBeUndefined()
    expect(await read(id)).toMatchObject({ settled: 0, settledBy: [] })
    expect(await shop.balance(TDS)).toBe(tds)
    expect(await shop.balance("Bank")).toBe(bank)
  })

  it("is never more than what is open, and belongs to money that comes in", async () => {
    const contact = await customer()
    const id = await invoice(contact)
    const much = await receive(contact, 100_000, [
      { documentId: id, amount: 100_000, tds: 5_001 },
    ])
    expect(much.error?.code).toBe("CONFLICT")
    expect((await read(id)).settled).toBe(0)
    const nothing = await receive(contact, 100, [{ documentId: id, amount: 0, tds: 0 }])
    expect(nothing.error?.code).toBe("INVALID")
    const bill = await shop.buy(shop.known.saree, 1, 100_000)
    const paid = await send(PAY, {
      kind: "paid",
      values: shop.payment(shop.known.vendor, 90_000, [
        { documentId: bill.id, amount: 90_000, tds: 1_000 },
      ]),
    })
    expect(paid.error?.code).toBe("INVALID")
  })

  it("can come later by itself, or cover an invoice while the money is an advance", async () => {
    const contact = await customer()
    const [first, second] = [await invoice(contact), await invoice(contact)]
    expect((await deduct(first)).error).toBeUndefined()
    expect((await read(first)).settled).toBe(10_000)
    const mixed = await receive(contact, 50_000, [
      { documentId: second, amount: 0, tds: 2_000 },
    ])
    expect(mixed.error).toBeUndefined()
    expect((await read(second)).settled).toBe(2_000)
    expect((await deduct(first, { amount: 95_001 })).error?.code).toBe("CONFLICT")
    expect((await deduct(first, { date: addDays(TODAY, -1) })).error?.code).toBe(
      "INVALID"
    )
    const both = await Promise.all([
      deduct(first, { amount: 95_000 }),
      deduct(first, { amount: 95_000 }),
    ])
    expect(both.filter((answer) => answer.error).length).toBe(1)
  })
})

describe("a bad debt", () => {
  it("closes the invoice as a loss, and opens it again when they pay after all", async () => {
    const contact = await customer()
    const id = await invoice(contact)
    const lost = await shop.balance("Bad debts")
    expect((await deduct(id, { kind: "badDebt" })).error?.code).toBe("INVALID")
    const values = { kind: "badDebt", amount: 105_000, note: "The shop has closed" }
    expect((await deduct(id, values)).error).toBeUndefined()
    const closed = await read(id)
    expect(closed).toMatchObject({ settled: 105_000, lost: true })
    expect((await shop.balance("Bad debts")) - lost).toBe(105_000)
    // It counts as settled, so the invoice itself cannot be cancelled now.
    expect((await send(CANCEL, { id })).error?.code).toBe("CONFLICT")
    const own = closed.settledBy[0].linkId
    expect((await send(UNDO, { id: own })).error).toBeUndefined()
    expect((await send(UNDO, { id: own })).error?.code).toBe("CONFLICT")
    expect(await read(id)).toMatchObject({ settled: 0, lost: false, settledBy: [] })
    expect(await shop.balance("Bad debts")).toBe(lost)
    expect((await send(CANCEL, { id })).error).toBeUndefined()
  })

  it("is only for people who may approve payments, and for invoices", async () => {
    const contact = await customer()
    const id = await invoice(contact)
    const clerk = await join(shop.place, "Accountant", "chennai", "Kavin Clerk")
    const sales = await join(shop.place, "Sales", "chennai", "Selvi Sales")
    const manager = await join(shop.place, "Branch manager", "chennai", "Mani Manager")
    const loss = { kind: "badDebt", note: "Never came" }
    expect((await deduct(id, loss, clerk)).error?.code).toBe("NOT_ALLOWED")
    expect((await deduct(id, {}, sales)).error?.code).toBe("NOT_ALLOWED")
    expect((await deduct(id, { amount: 1_000 }, clerk)).error).toBeUndefined()
    expect((await deduct(id, { ...loss, amount: 1_000 }, manager)).error).toBeUndefined()
    const { settledBy } = await read(id)
    const idOf = (type: string) => settledBy.find((one) => one.type === type)!.linkId
    expect((await send(UNDO, { id: idOf("badDebt") }, clerk)).error?.code).toBe(
      "NOT_ALLOWED"
    )
    expect((await send(UNDO, { id: idOf("tds") }, clerk)).error).toBeUndefined()

    const bill = await shop.buy(shop.known.saree, 1, 100_000)
    expect((await deduct(bill.id)).error?.code).toBe("NOT_FOUND")
    const other = await createOrganisation("Debt Strangers")
    const ask = (query: string, more: object) =>
      other.owner.browser.send(query, { at: other.at, ...more })
    const values = { kind: "tds", date: TODAY, amount: 1, note: "" }
    expect((await ask(DEDUCT, { documentId: id, values })).error?.code).toBe("NOT_FOUND")
    expect((await ask(UNDO, { id: idOf("badDebt") })).error?.code).toBe("NOT_FOUND")
  })
})

it("keeps the statement equal to what the customer owes, and lists the TDS to claim", async () => {
  const contact = await customer()
  const id = await invoice(contact, 2)
  await receive(contact, 100_000, [{ documentId: id, amount: 100_000, tds: 20_000 }])
  await deduct(id, { kind: "badDebt", amount: 30_000, note: "Broken buttons" })
  const period = { from: addDays(TODAY, -5), to: TODAY }
  const rowsOf = async (report: string, more: object = {}) => {
    const { tables } = await shop.owner.browser.do<{
      tables: { rows: { kind: string; cells: (string | number | null)[] }[] }[]
    }>(REPORT, { at: shop.at, request: { id: report, ...period, view: "one", ...more } })
    return tables[0].rows.map((row) => row.cells)
  }
  const statement = await rowsOf("customerStatement", { contactId: contact })
  const names = statement.map((cells) => cells[1])
  expect(names).toContain("TDS held back")
  // The customer gets this paper, so it does not say that we gave up.
  expect(names).toContain("Adjustment")
  expect(statement.at(-1)!.at(-1)).toBe(60_000)
  const held = await rowsOf("customerTds")
  expect(held.filter((cells) => cells[0] === "Ravi Traders").length).toBeGreaterThan(0)
  expect(held.at(-1)!.at(-1)).toBe(await shop.balance(TDS))
})
