import { beforeAll, describe, expect, it } from "vitest"
import { createOrganisation, join, type Person } from "./browser"
import {
  contactValues,
  itemValues,
  openShop,
  SAVE_CONTACT,
  SAVE_ITEM,
  type Shop,
} from "./trade"

const SAVE_LIST = `mutation($at: PlaceInput!, $id: ID, $values: PriceListInput!) { savePriceList(at: $at, id: $id, values: $values) }`
const SET_RATE = `mutation($at: PlaceInput!, $id: ID!, $itemId: ID!, $rate: Paise) { setListRate(at: $at, id: $id, itemId: $itemId, rate: $rate) }`
const CLOSE = `mutation($at: PlaceInput!, $id: ID!, $closed: Boolean!) { setPriceListClosed(at: $at, id: $id, closed: $closed) }`
const LISTS = `query($at: PlaceInput!, $withClosed: Boolean) { priceLists(at: $at, withClosed: $withClosed) { id name change closed customers ownRates } }`
const LIST = `query($at: PlaceInput!, $id: ID!) { priceList(at: $at, id: $id) { mayChange rates { itemId normal rate } } }`
const RATES = `query($at: PlaceInput!, $contactId: ID, $itemIds: [ID!]!) { customerRates(at: $at, contactId: $contactId, itemIds: $itemIds) { itemId rate } }`
const CONTACT = `query($at: PlaceInput!, $id: ID!) { contact(at: $at, id: $id) { priceListId priceList } }`
const HISTORY = `query($at: PlaceInput!, $id: ID!) { history(at: $at, first: 10, entityType: "priceList", entityId: $id) { rows { action changes { field before after } } } }`

let shop: Shop
let clerk: Person, viewer: Person, manager: Person
let cheap: string, dear: string
let lists = 0

beforeAll(async () => {
  shop = await openShop()
  clerk = await join(shop.place, "Accountant", "chennai", "Kavin Clerk")
  viewer = await join(shop.place, "Viewer", "chennai", "Vani Viewer")
  manager = await join(shop.place, "Branch manager", "chennai", "Mani Manager")
  const add = (code: string, saleRate: number) =>
    shop.owner.browser.do<string>(SAVE_ITEM, {
      at: shop.at,
      values: itemValues(code, { saleRate }),
    })
  cheap = await add("CHEAP", 333)
  dear = await add("DEAR", 200_000)
})

const addList = (change: number, name = `List ${++lists}`) =>
  shop.owner.browser.do<string>(SAVE_LIST, { at: shop.at, values: { name, change } })
const customerWith = (priceListId: string | null) =>
  shop.owner.browser.do<string>(SAVE_CONTACT, {
    at: shop.at,
    values: contactValues("Ravi Traders", { priceListId }),
  })
async function ratesOf(contactId: string | null, person: Person = shop.owner) {
  const rows = await person.browser.do<{ itemId: string; rate: number }[]>(RATES, {
    at: shop.at,
    contactId,
    itemIds: [cheap, dear],
  })
  const rateOf = (id: string) => rows.find((row) => row.itemId === id)?.rate
  return [rateOf(cheap), rateOf(dear)]
}

describe("price lists", () => {
  it("suggest the share of the normal rate, or the item's own rate", async () => {
    const list = await addList(-1_250)
    const customer = await customerWith(list)
    // ₹3.33 less 12.5% is ₹2.91375.
    expect(await ratesOf(customer, clerk)).toEqual([291, 175_000])
    const set = (rate: number | null) =>
      shop.owner.browser.do(SET_RATE, { at: shop.at, id: list, itemId: dear, rate })
    await set(150_050)
    expect(await ratesOf(customer)).toEqual([291, 150_050])
    await set(0)
    expect(await ratesOf(customer)).toEqual([291, 0])
    await set(null)
    expect(await ratesOf(customer)).toEqual([291, 175_000])
    expect(await ratesOf(await customerWith(null))).toEqual([333, 200_000])
    expect(await ratesOf(null)).toEqual([333, 200_000])
  })

  it("go back to the normal rates once closed, and say so on the customer", async () => {
    const list = await addList(1_000, "Retail")
    const customer = await customerWith(list)
    expect(await ratesOf(customer)).toEqual([366, 220_000])
    await shop.owner.browser.do(CLOSE, { at: shop.at, id: list, closed: true })
    expect(await ratesOf(customer)).toEqual([333, 200_000])
    expect(await shop.owner.browser.do(CONTACT, { at: shop.at, id: customer })).toEqual({
      priceListId: list,
      priceList: "Retail (closed)",
    })
    const open = await shop.owner.browser.do<{ id: string }[]>(LISTS, { at: shop.at })
    expect(open.some((entry) => entry.id === list)).toBe(false)
    const all = await shop.owner.browser.do<object[]>(LISTS, {
      at: shop.at,
      withClosed: true,
    })
    expect(all).toContainEqual({
      id: list,
      name: "Retail",
      change: 1_000,
      closed: true,
      customers: 1,
      ownRates: 0,
    })
  })

  it("stay with a customer when software does not know of them", async () => {
    const list = await addList(-500)
    const customer = await customerWith(list)
    await shop.owner.browser.do(SAVE_CONTACT, {
      at: shop.at,
      id: customer,
      values: contactValues("Ravi and Sons"),
    })
    const contact = await shop.owner.browser.do<{ priceListId: string }>(CONTACT, {
      at: shop.at,
      id: customer,
    })
    expect(contact.priceListId).toBe(list)
  })

  it("need a new name and a sensible percentage", async () => {
    await addList(-100, "Wholesale")
    const save = (values: object) =>
      shop.owner.browser.send(SAVE_LIST, { at: shop.at, values })
    expect((await save({ name: "wholesale", change: 0 })).error?.code).toBe("CONFLICT")
    expect((await save({ name: "Free", change: -10_001 })).error?.code).toBe("INVALID")
    expect((await save({ name: "Much", change: 10_001 })).error?.code).toBe("INVALID")
    const list = await addList(0)
    const negative = await shop.owner.browser.send(SET_RATE, {
      at: shop.at,
      id: list,
      itemId: dear,
      rate: -1,
    })
    expect(negative.error?.code).toBe("INVALID")
  })

  it("are changed only by people who may change items in all branches", async () => {
    const list = await addList(-500)
    for (const person of [manager, clerk, viewer]) {
      const { browser } = person
      for (const answer of [
        await browser.send(SAVE_LIST, {
          at: shop.at,
          values: { name: "Mine", change: 0 },
        }),
        await browser.send(SAVE_LIST, {
          at: shop.at,
          id: list,
          values: { name: "Mine", change: 0 },
        }),
        await browser.send(SET_RATE, { at: shop.at, id: list, itemId: dear, rate: 1 }),
        await browser.send(CLOSE, { at: shop.at, id: list, closed: true }),
      ])
        expect(answer.error?.code).toBe("NOT_ALLOWED")
    }
    expect(await manager.browser.do(LIST, { at: shop.at, id: list })).toEqual({
      mayChange: false,
      rates: [],
    })
    // Nobody reads rates who writes nothing for customers.
    const refused = await viewer.browser.send(RATES, { at: shop.at, itemIds: [dear] })
    expect(refused.error?.code).toBe("NOT_ALLOWED")
  })

  it("write down who changed what", async () => {
    const list = await addList(-500, "Dealers")
    await shop.owner.browser.do(SET_RATE, {
      at: shop.at,
      id: list,
      itemId: dear,
      rate: 190_000,
    })
    const { rows } = await shop.owner.browser.do<{ rows: object[] }>(HISTORY, {
      at: shop.at,
      id: list,
    })
    expect(rows).toEqual([
      {
        action: "priceList.rate",
        changes: [{ field: "DEAR item", before: null, after: "₹1,900.00" }],
      },
      {
        action: "priceList.added",
        changes: [
          { field: "Name", before: null, after: "Dealers" },
          { field: "Rates", before: null, after: "5% below the normal rate" },
        ],
      },
    ])
  })

  it("stay inside their organisation", async () => {
    const list = await addList(-500)
    const customer = await customerWith(list)
    const other = await createOrganisation("Price Strangers")
    const ask = (query: string, variables: object) =>
      other.owner.browser.send(query, { at: other.at, ...variables })
    expect((await ask(LISTS, { withClosed: true })).data?.priceLists).toEqual([])
    expect((await ask(LIST, { id: list })).error?.code).toBe("NOT_FOUND")
    expect((await ask(CLOSE, { id: list, closed: true })).error?.code).toBe("NOT_FOUND")
    expect((await ask(RATES, { contactId: customer, itemIds: [dear] })).error?.code).toBe(
      "NOT_FOUND"
    )
    expect(
      (await ask(SAVE_CONTACT, { values: contactValues("Theft", { priceListId: list }) }))
        .error?.code
    ).toBe("INVALID")
  })
})
