import { randomUUID } from "node:crypto"
import { beforeAll, describe, expect, it } from "vitest"
import { payableOf } from "@/shared/trade/counter"
import { createOrganisation, join, TODAY, type Person } from "./browser"
import {
  CANCEL_PAYMENT,
  contactValues,
  itemValues,
  openShop,
  SAVE_CONTACT,
  SAVE_ITEM,
  type Shop,
} from "./trade"

const SELL = `mutation($at: PlaceInput!, $values: CounterSaleInput!) { sellAtCounter(at: $at, values: $values) { id documentId total payable change } }`
const CANCEL = `mutation($at: PlaceInput!, $id: ID!) { cancelCounterSale(at: $at, id: $id) }`
const DAY = `query($at: PlaceInput!, $date: Day!) { counterDay(at: $at, date: $date) { id number customer isWalkIn mode payable given soldBy cancelled } }`
const CASH = `query($at: PlaceInput!) { accountChoices(at: $at, purpose: money) { id name } }`
const PAPER = `query($at: PlaceInput!, $id: ID!) { document(at: $at, id: $id) { status total settled placeOfSupply contact settledBy { type linkId } } }`
const STOCK = `query($at: PlaceInput!, $id: ID!) { item(at: $at, id: $id) { branches { quantity } } }`
const SAVE_RULE = `mutation($at: PlaceInput!, $kind: String!, $name: String!, $active: Boolean!, $conditions: RuleDocument!, $steps: RuleDocument!) { saveApprovalRule(at: $at, kind: $kind, name: $name, active: $active, conditions: $conditions, steps: $steps) }`
type Sold = {
  id: string
  documentId: string
  total: number
  payable: number
  change: number
}

let shop: Shop
let cash: string
let soap: string
beforeAll(async () => {
  shop = await openShop()
  const money = await shop.owner.browser.do<{ id: string; name: string }[]>(CASH, {
    at: shop.at,
  })
  cash = money.find((account) => account.name === "Cash")!.id
  // ₹33.33 and 5% GST, so that a sale has paise.
  soap = await shop.owner.browser.do<string>(SAVE_ITEM, {
    at: shop.at,
    values: itemValues("SOAP", { saleRate: 3_333 }),
  })
  await shop.buy(soap, 100, 2_000)
})
const send = (query: string, more: object, person: Person = shop.owner) =>
  person.browser.send(query, { at: shop.at, ...more })
/** Three pieces cost ₹104.99 with GST: ₹105 in cash. */
const sale = (more: object = {}) => ({
  id: randomUUID(),
  branchId: shop.place.branchId("chennai"),
  contactId: null,
  lines: [{ itemId: soap, quantity: 3_000, rate: 3_333 }],
  discount: 0,
  mode: "cash",
  accountId: cash,
  payable: 10_500,
  given: 20_000,
  ...more,
})
const sell = async (more: object = {}) => {
  const answer = await send(SELL, { values: sale(more) })
  if (answer.error) throw new Error(`${answer.error.code}: ${answer.error.message}`)
  return answer.data!.sellAtCounter as Sold
}
const books = async () => ({
  cash: await shop.balance("Cash"),
  bank: await shop.balance("Bank"),
  owed: await shop.balance("Receivables"),
  rounding: await shop.balance("Rounding"),
  sales: await shop.balance("Sales"),
})
const pieces = async () =>
  (
    await shop.owner.browser.do<{ branches: { quantity: number }[] }>(STOCK, {
      at: shop.at,
      id: soap,
    })
  ).branches[0].quantity / 1000

describe("a sale at the counter", () => {
  it("writes the invoice and takes the money in one step", async () => {
    const [before, there] = [await books(), await pieces()]
    const sold = await sell()
    expect(sold).toMatchObject({ total: 10_499, payable: 10_500, change: 9_500 })
    const paper = await shop.owner.browser.do<{ contact: string; placeOfSupply: string }>(
      PAPER,
      { at: shop.at, id: sold.documentId }
    )
    expect(paper).toMatchObject({
      status: "open",
      settled: 10_499,
      contact: "Walk-in customer",
      placeOfSupply: "33",
    })
    const after = await books()
    expect(after.cash - before.cash).toBe(10_500)
    expect(after.owed).toBe(before.owed)
    expect(Math.abs(after.rounding - before.rounding)).toBe(1)
    expect(await pieces()).toBe(there - 3)

    expect((await send(CANCEL, { id: sold.id })).error).toBeUndefined()
    expect(await books()).toEqual(before)
    expect(await pieces()).toBe(there)
    expect((await send(CANCEL, { id: sold.id })).error?.code).toBe("CONFLICT")
  })

  it("happens once, however often the button is pressed", async () => {
    const before = await pieces()
    const values = sale()
    const answers = await Promise.all([
      send(SELL, { values }),
      send(SELL, { values }),
      send(SELL, { values }),
    ])
    const sold = answers.map((answer) => (answer.data!.sellAtCounter as Sold).documentId)
    expect(new Set(sold).size).toBe(1)
    expect(await pieces()).toBe(before - 3)
    // Something was added to the same sale, whose answer got lost.
    const more = { ...values, payable: 99_900, given: null }
    const again = await send(SELL, { values: more })
    expect(again.error?.message).toContain("sold already, for ₹105.00")
  })

  it("is exact by UPI and card, with a discount and a known customer", async () => {
    const before = await books()
    const contactId = (
      await send(SAVE_CONTACT, {
        // From another state, but the goods are handed over here.
        values: contactValues("Meera from Kochi", { stateCode: "32" }),
      })
    ).data!.saveContact as string
    // 10% off ₹99.99 is ₹89.99, and GST on that is ₹4.50.
    const sold = await sell({
      contactId,
      discount: 1_000,
      mode: "upi",
      accountId: shop.known.bank,
      payable: 9_449,
      given: null,
    })
    expect(sold).toMatchObject({ total: 9_449, payable: 9_449, change: 0 })
    expect((await books()).bank - before.bank).toBe(9_449)
    expect((await books()).rounding).toBe(before.rounding)
    expect(
      await shop.owner.browser.do(PAPER, { at: shop.at, id: sold.documentId })
    ).toMatchObject({ contact: "Meera from Kochi", placeOfSupply: "33" })
  })

  it("does nothing at all when something is wrong", async () => {
    const [before, there] = [await books(), await pieces()]
    const code = async (more: object) =>
      (await send(SELL, { values: sale(more) })).error?.code
    expect(await code({ payable: 10_400 })).toBe("CONFLICT")
    expect(await code({ given: 10_000 })).toBe("INVALID")
    expect(await code({ lines: [] })).toBe("INVALID")
    expect(await code({ accountId: soap })).toBe("INVALID")
    expect(
      await code({
        lines: [{ itemId: soap, quantity: 1_000_000, rate: 100 }],
        payable: 10_500_000 / 100,
        given: null,
      })
    ).toBe("CONFLICT")
    expect(await books()).toEqual(before)
    expect(await pieces()).toBe(there)
  })

  it("gives its rounding back when only the receipt is cancelled", async () => {
    const before = await books()
    const sold = await sell()
    const { settledBy } = await shop.owner.browser.do<{
      settledBy: { linkId: string }[]
    }>(PAPER, { at: shop.at, id: sold.documentId })
    expect(
      (await send(CANCEL_PAYMENT, { id: settledBy[0].linkId })).error
    ).toBeUndefined()
    const after = await books()
    expect(after.cash).toBe(before.cash)
    expect(after.rounding).toBe(before.rounding)
    expect(after.owed - before.owed).toBe(10_499)
  })
})

describe("the day at the counter", () => {
  it("lists every sale, and the drawer holds exactly the cash", async () => {
    const other = await openShop()
    const shopCash = (
      await other.owner.browser.do<{ id: string; name: string }[]>(CASH, { at: other.at })
    ).find((account) => account.name === "Cash")!.id
    const item = await other.owner.browser.do<string>(SAVE_ITEM, {
      at: other.at,
      values: itemValues("TEA", { saleRate: 1_777 }),
    })
    await other.buy(item, 50, 1_000)
    for (const [count, mode] of [
      [1, "cash"],
      [2, "cash"],
      [5, "cash"],
      [3, "card"],
    ] as const) {
      const taxable = 1_777 * count
      const half = Math.round((taxable * 250) / 10_000)
      const done = await other.owner.browser.send(SELL, {
        at: other.at,
        values: {
          id: randomUUID(),
          branchId: other.place.branchId("chennai"),
          contactId: null,
          lines: [{ itemId: item, quantity: count * 1000, rate: 1_777 }],
          discount: 0,
          mode,
          accountId: mode === "cash" ? shopCash : other.known.bank,
          payable: payableOf(taxable + 2 * half, mode),
          given: null,
        },
      })
      expect(done.error).toBeUndefined()
    }
    const day = await other.owner.browser.do<
      { mode: string; payable: number; isWalkIn: boolean }[]
    >(DAY, { at: other.at, date: TODAY })
    expect(day.map((one) => one.mode)).toEqual(["card", "cash", "cash", "cash"])
    const drawer = day
      .filter((one) => one.mode === "cash")
      .reduce((total, one) => total + one.payable, 0)
    expect(await other.balance("Cash")).toBe(drawer)
    expect(drawer % 100).toBe(0)
  })

  it("is for people who write invoices and take money, in their branch", async () => {
    const clerk = await join(shop.place, "Accountant", "chennai", "Kavin Clerk")
    const sales = await join(shop.place, "Sales", "chennai", "Selvi Sales")
    expect((await send(SELL, { values: sale() }, clerk)).error).toBeUndefined()
    // May write invoices, but not take money.
    expect((await send(SELL, { values: sale() }, sales)).error?.code).toBe("NOT_ALLOWED")
    const far = sale({ branchId: shop.place.branchId("madurai") })
    expect((await send(SELL, { values: far }, clerk)).error).toBeDefined()
    const sold = await sell()
    expect((await send(CANCEL, { id: sold.id }, sales)).error?.code).toBe("NOT_ALLOWED")
    const stranger = await createOrganisation("Counter Strangers")
    const ask = (query: string, more: object) =>
      stranger.owner.browser.send(query, { at: stranger.at, ...more })
    expect((await ask(CANCEL, { id: sold.id })).error?.code).toBe("NOT_FOUND")
    expect((await ask(DAY, { date: TODAY })).data!.counterDay).toEqual([])
  })

  it("leaves a sale that needs approval to the invoices", async () => {
    const strict = await openShop()
    const item = await strict.owner.browser.do<string>(SAVE_ITEM, {
      at: strict.at,
      values: itemValues("GOLD"),
    })
    await strict.buy(item, 5, 1_000)
    await join(strict.place, "Branch manager", "chennai", "Mani Manager")
    const rule = await strict.owner.browser.send(SAVE_RULE, {
      at: strict.at,
      kind: "invoice",
      name: "All invoices",
      active: true,
      conditions: [],
      steps: [
        {
          approvers: [{ type: "role", roleId: strict.place.roleId("Branch manager") }],
          needs: "one",
          timeLimit: null,
        },
      ],
    })
    if (rule.error) throw new Error(JSON.stringify(rule.error))
    const sold = await strict.owner.browser.send(SELL, {
      at: strict.at,
      values: {
        ...sale(),
        branchId: strict.place.branchId("chennai"),
        lines: [{ itemId: item, quantity: 1_000, rate: 200_000 }],
        mode: "card",
        accountId: strict.known.bank,
        payable: 210_000,
        given: null,
      },
    })
    expect(sold.error?.message).toContain("needs approval first")
  })
})
