import { randomUUID } from "node:crypto"
import { expect, it } from "vitest"
import { writtenOffBy } from "@/shared/accounting/depreciation"
import { TODAY } from "./browser"
import {
  contactValues,
  itemValues,
  lineOf,
  openShop,
  PAY,
  SAVE,
  SAVE_CONTACT,
  SAVE_ITEM,
  SUBMIT,
} from "./trade"

const TO = `mutation($at: PlaceInput!, $id: ID!, $to: DocumentKind) { convertDocument(at: $at, id: $id, to: $to) }`
const SPEND = `mutation($at: PlaceInput!, $values: ExpenseInput!) { recordExpense(at: $at, values: $values) { id } }`
const ADD_COST = `mutation($at: PlaceInput!, $documentId: ID!, $values: ExtraCostInput!) { addExtraCost(at: $at, documentId: $documentId, values: $values) }`
const SELL = `mutation($at: PlaceInput!, $values: CounterSaleInput!) { sellAtCounter(at: $at, values: $values) { payable change } }`
const STOCK = `query($at: PlaceInput!, $id: ID!) { item(at: $at, id: $id) { branches { quantity value } } }`
const COSTS = `query($at: PlaceInput!) { accountChoices(at: $at, purpose: costs) { id name } }`
const MONEY = `query($at: PlaceInput!) { accountChoices(at: $at, purpose: money) { id name } }`

/** One shop from the first purchase to the counter, with every number on the way. */
it("a whole shop comes out to the paisa", async () => {
  const shop = await openShop()
  const { browser } = shop.owner
  const run = <Value>(query: string, more: object) =>
    browser.do<Value>(query, { at: shop.at, ...more })
  const named = async (query: string, name: string) =>
    (await run<{ id: string; name: string }[]>(query, {})).find(
      (one) => one.name === name
    )!.id
  const shelf = async () => {
    const { branches } = await run<{ branches: { quantity: number; value: number }[] }>(
      STOCK,
      { id: button }
    )
    return [branches[0].quantity / 1000, branches[0].value / 100]
  }
  /** Makes the next paper, writes its lines and issues it. */
  const next = async (
    id: string,
    to: string,
    contact: string,
    lines: object[],
    more = {}
  ) => {
    const draft = await run<string>(TO, { id, to })
    await run(SAVE, { id: draft, kind: to, values: shop.values(contact, lines, more) })
    await run(SUBMIT, { id: draft })
    return draft
  }
  const left = async (id: string) => {
    const { status, lines } = await shop.document(id)
    return [status, lines[0].left / 1000]
  }

  const button = await run<string>(SAVE_ITEM, {
    values: itemValues("TB-1", {
      hsn: "9606",
      packUnit: "box",
      packSize: 12_000,
      purchaseRate: 1_000,
      saleRate: 1_500,
    }),
  })
  const mills = await run<string>(SAVE_CONTACT, {
    values: contactValues("Test Mills", { isCustomer: false, isVendor: true }),
  })
  const stores = await run<string>(SAVE_CONTACT, { values: contactValues("Test Stores") })
  const boxes = (count: number) => lineOf(button, count, 12_000, { unit: "box" })
  const pieces = (count: number) => lineOf(button, count, 1_500)

  // Buying
  const order = await shop.issue("purchaseOrder", shop.values(mills, [boxes(10)]))
  expect((await shop.document(order.id)).total).toBe(120_000)
  const receipt = await next(order.id, "goodsReceipt", mills, [boxes(6)])
  expect(await left(order.id)).toEqual(["open", 4])
  expect(await shelf()).toEqual([72, 720])
  await next(order.id, "goodsReceipt", mills, [boxes(4)])
  expect(await left(order.id)).toEqual(["closed", 0])
  expect(await shelf()).toEqual([120, 1_200])
  const bill = await next(receipt, "bill", mills, [boxes(6)], { reference: "TM-1" })
  expect((await shop.document(bill)).total).toBe(72_000)
  const spent = await run<{ id: string }>(SPEND, {
    values: {
      branchId: shop.place.branchId("chennai"),
      date: TODAY,
      accountId: await named(COSTS, "Transport"),
      amount: 7_200,
      description: "Auto for buttons",
      payee: "",
      paidFromId: await named(MONEY, "Cash"),
    },
  })
  await run(ADD_COST, {
    documentId: bill,
    values: {
      source: "expense",
      sourceId: spent.id,
      amount: 7_200,
      by: "value",
      date: TODAY,
    },
  })
  // ₹10.60 each.
  expect(await shelf()).toEqual([120, 1_272])

  // Selling
  const sale = await shop.issue("salesOrder", shop.values(stores, [pieces(50)]))
  expect((await shop.document(sale.id)).total).toBe(78_750)
  await next(sale.id, "deliveryChallan", stores, [pieces(20)])
  expect(await left(sale.id)).toEqual(["open", 30])
  expect((await shelf())[0]).toBe(100)
  const invoice = await next(sale.id, "invoice", stores, [pieces(30)])
  expect((await shop.document(invoice)).total).toBe(47_250)
  expect(await left(sale.id)).toEqual(["closed", 0])
  expect((await shelf())[0]).toBe(70)
  await run(PAY, {
    kind: "received",
    values: shop.payment(stores, 46_350, [
      { documentId: invoice, amount: 46_350, tds: 900 },
    ]),
  })
  expect((await shop.document(invoice)).settled).toBe(47_250)

  // The counter: ₹78.76 with GST
  const sold = await run<{ payable: number; change: number }>(SELL, {
    values: {
      id: randomUUID(),
      branchId: shop.place.branchId("chennai"),
      contactId: null,
      lines: [{ itemId: button, quantity: 5_000, rate: 1_500 }],
      discount: 0,
      mode: "cash",
      accountId: await named(MONEY, "Cash"),
      payable: 7_900,
      given: 10_000,
    },
  })
  expect(sold).toEqual({ payable: 7_900, change: 2_100 })
  expect(await shelf()).toEqual([65, 689])

  // The computer
  const computer = {
    cost: 6_000_000,
    residual: 0,
    usedFrom: "2026-12-01",
    method: "straight" as const,
    lifeMonths: 36,
    rate: null,
    opening: 0,
    openingOn: null,
  }
  expect(writtenOffBy(computer, "2026-12-31")).toBe(169_708)
})
