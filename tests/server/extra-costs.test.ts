import { beforeAll, describe, expect, it } from "vitest"
import { addDays } from "@/shared/dates"
import { createOrganisation, join, TODAY, type Person } from "./browser"
import { CANCEL, itemValues, lineOf, openShop, SAVE_ITEM, type Shop } from "./trade"

const CHOICES = `query($at: PlaceInput!, $documentId: ID!) { costChoices(at: $at, documentId: $documentId) { source id account name left } }`
const ADD = `mutation($at: PlaceInput!, $documentId: ID!, $values: ExtraCostInput!) { addExtraCost(at: $at, documentId: $documentId, values: $values) }`
const UNDO = `mutation($at: PlaceInput!, $id: ID!) { cancelExtraCost(at: $at, id: $id) }`
const BILL = `query($at: PlaceInput!, $id: ID!) { document(at: $at, id: $id) { editable hasGoods costs { id amount isHere label otherId } } }`
const ITEM = `query($at: PlaceInput!, $id: ID!) { item(at: $at, id: $id) { branches { quantity value } } }`
const ACCOUNTS = `query($at: PlaceInput!) { accountChoices(at: $at, purpose: costs) { id name } }`
const SPEND = `mutation($at: PlaceInput!, $values: ExpenseInput!) { recordExpense(at: $at, values: $values) { id status } }`
const CANCEL_EXPENSE = `mutation($at: PlaceInput!, $id: ID!) { cancelExpense(at: $at, id: $id) }`
type Choice = { source: string; id: string; account: string; name: string; left: number }

let shop: Shop
let transport: string
let count = 0
beforeAll(async () => {
  shop = await openShop()
  const accounts = await shop.owner.browser.do<{ id: string; name: string }[]>(ACCOUNTS, {
    at: shop.at,
  })
  transport = accounts.find((account) => account.name === "Transport")!.id
})
const send = (query: string, more: object, person: Person = shop.owner) =>
  person.browser.send(query, { at: shop.at, ...more })
const item = async () =>
  (await send(SAVE_ITEM, { values: itemValues(`FR${++count}`) })).data!.saveItem as string
const freight = (amount: number) =>
  lineOf(null, 1, amount, { accountId: transport, description: "Lorry" })
/** The transporter's own bill. Returns its line, as it is offered. */
const lorry = (amount: number) =>
  shop.issue("bill", shop.values(shop.known.vendor, [freight(amount)]))
const choices = async (documentId: string) =>
  (await send(CHOICES, { documentId })).data!.costChoices as Choice[]
const add = (documentId: string, choice: Choice, amount: number, more: object = {}) =>
  send(ADD, {
    documentId,
    values: {
      source: choice.source,
      sourceId: choice.id,
      amount,
      by: "value",
      date: TODAY,
      ...more,
    },
  })
/** Pieces on the shelf, and what they are worth. */
const shelf = async (id: string) => {
  const { branches } = await shop.owner.browser.do<{
    branches: { quantity: number; value: number }[]
  }>(ITEM, { at: shop.at, id })
  return [branches[0].quantity / 1000, branches[0].value]
}
const books = async () => ({
  transport: await shop.balance("Transport"),
  inventory: await shop.balance("Inventory"),
  sold: await shop.balance("Cost of goods sold"),
})
const billOf = (id: string) =>
  shop.owner.browser.do<{
    editable: string
    hasGoods: boolean
    costs: { id: string; amount: number; isHere: boolean; otherId: string | null }[]
  }>(BILL, { at: shop.at, id })

describe("freight", () => {
  it("raises what the goods cost, by their value, and only once", async () => {
    const [dear, cheap] = [await item(), await item()]
    const goods = await shop.issue(
      "bill",
      shop.values(shop.known.vendor, [
        lineOf(dear, 3, 100_000),
        lineOf(cheap, 10, 10_000),
      ])
    )
    const carrier = await lorry(50_000)
    const before = await books()
    const [choice] = (await choices(goods.id)).filter((one) => one.left === 50_000)
    expect(choice).toMatchObject({ source: "bill", account: "Transport" })
    expect((await add(goods.id, choice, 50_001)).error?.code).toBe("INVALID")
    expect((await add(goods.id, choice, 40_000)).error).toBeUndefined()
    expect(await shelf(dear)).toEqual([3, 330_000])
    expect(await shelf(cheap)).toEqual([10, 110_000])
    expect(await books()).toEqual({
      transport: before.transport - 40_000,
      inventory: before.inventory + 40_000,
      sold: before.sold,
    })
    const rest = (await choices(goods.id)).find((one) => one.id === choice.id)!
    expect(rest.left).toBe(10_000)
    // Two people press at the same moment.
    const both = await Promise.all([
      add(goods.id, rest, 10_000),
      add(goods.id, rest, 10_000),
    ])
    expect(both.filter((answer) => answer.error).length).toBe(1)
    expect((await choices(goods.id)).some((one) => one.id === choice.id)).toBe(false)

    // Both bills know of it, and neither can go away under it.
    expect(await billOf(goods.id)).toMatchObject({
      editable: "paper",
      hasGoods: true,
      costs: [
        { amount: 40_000, isHere: true, otherId: carrier.id },
        { amount: 10_000, isHere: true },
      ],
    })
    expect(await billOf(carrier.id)).toMatchObject({
      editable: "paper",
      hasGoods: false,
      costs: [{ amount: 40_000, isHere: false, otherId: goods.id }, { isHere: false }],
    })
    for (const id of [goods.id, carrier.id])
      expect((await send(CANCEL, { id })).error?.message).toContain(
        "Freight of this bill"
      )
    for (const cost of (await billOf(goods.id)).costs)
      expect((await send(UNDO, { id: cost.id })).error).toBeUndefined()
    expect(await books()).toEqual(before)
    expect(await shelf(dear)).toEqual([3, 300_000])
    expect((await send(CANCEL, { id: carrier.id })).error).toBeUndefined()
  })

  it("goes to the cost of a sale for the pieces that are gone", async () => {
    const id = await item()
    const goods = await shop.buy(id, 10, 10_000)
    await shop.sell(id, 6, 20_000)
    await lorry(5_000)
    const before = await books()
    const choice = (await choices(goods.id)).find((one) => one.left === 5_000)!
    await add(goods.id, choice, 5_000, { by: "quantity" })
    expect(await shelf(id)).toEqual([4, 42_000])
    expect(await books()).toEqual({
      transport: before.transport - 5_000,
      inventory: before.inventory + 2_000,
      sold: before.sold + 3_000,
    })
    // Three more leave with their part of it, so only one piece gives it back.
    await shop.sell(id, 3, 20_000)
    const [cost] = (await billOf(goods.id)).costs
    expect((await send(UNDO, { id: cost.id })).error).toBeUndefined()
    expect(await shelf(id)).toEqual([1, 10_000])
    const after = await books()
    expect(after.transport).toBe(before.transport)
    // Everything is as if the freight had never been there.
    expect(after.sold - before.sold).toBe(30_000)
    expect(after.inventory - before.inventory).toBe(-30_000)
    expect((await send(UNDO, { id: cost.id })).error?.code).toBe("CONFLICT")
  })

  it("can stand on the same bill, or be an expense that was paid in cash", async () => {
    const id = await item()
    const goods = await shop.issue(
      "bill",
      shop.values(shop.known.vendor, [lineOf(id, 5, 10_000), freight(2_500)])
    )
    // Its own freight is offered first.
    const [own] = await choices(goods.id)
    expect(own).toMatchObject({ source: "bill", left: 2_500 })
    await add(goods.id, own, 2_500)
    expect(await shelf(id)).toEqual([5, 52_500])

    const spent = await send(SPEND, {
      values: {
        branchId: shop.place.branchId("chennai"),
        date: TODAY,
        accountId: transport,
        amount: 1_500,
        description: "Auto from the station",
        payee: "Murugan",
        paidFromId: shop.known.bank,
      },
    })
    expect(spent.error).toBeUndefined()
    const expense = spent.data!.recordExpense as { id: string }
    const cash = (await choices(goods.id)).find((one) => one.source === "expense")!
    expect(cash).toMatchObject({ id: expense.id, name: "Auto from the station" })
    await add(goods.id, cash, 1_500)
    expect(await shelf(id)).toEqual([5, 54_000])
    expect((await send(CANCEL_EXPENSE, { id: expense.id })).error?.code).toBe("CONFLICT")
  })

  it("needs goods, a fitting day, the right and the same organisation", async () => {
    const id = await item()
    const goods = await shop.buy(id, 2, 10_000)
    const carrier = await lorry(700)
    const choice = (await choices(goods.id)).find((one) => one.left === 700)!
    expect((await send(CHOICES, { documentId: carrier.id })).error?.code).toBe("CONFLICT")
    const early = await add(goods.id, choice, 700, { date: addDays(TODAY, -1) })
    expect(early.error?.code).toBe("INVALID")
    const madurai = await shop.issue(
      "bill",
      shop.values(shop.known.vendor, [lineOf(id, 2, 10_000)], {
        branchId: shop.place.branchId("madurai"),
      })
    )
    // Another branch has its own transport.
    expect((await choices(madurai.id)).length).toBe(0)
    expect((await add(madurai.id, choice, 700)).error?.code).toBe("NOT_FOUND")
    const sales = await join(shop.place, "Sales", "chennai", "Selvi Sales")
    expect((await send(CHOICES, { documentId: goods.id }, sales)).error?.code).toBe(
      "NOT_ALLOWED"
    )
    const other = await createOrganisation("Freight Strangers")
    const strange = await other.owner.browser.send(CHOICES, {
      at: other.at,
      documentId: goods.id,
    })
    expect(strange.error?.code).toBe("NOT_FOUND")
  })
})
