import { beforeAll, describe, expect, it } from "vitest"
import { addDays, startOfFinancialYear } from "@/shared/dates"
import { createOrganisation, join, TODAY, type Person } from "./browser"
import { openShop, type Shop } from "./trade"

const SAVE = `mutation($at: PlaceInput!, $id: ID, $values: AssetInput!) { saveAsset(at: $at, id: $id, values: $values) }`
const BOOK = `mutation($at: PlaceInput!, $branchId: ID!, $month: String!) { bookDepreciation(at: $at, branchId: $branchId, month: $month) }`
const PREVIEW = `query($at: PlaceInput!, $branchId: ID!, $month: String!) { depreciationPreview(at: $at, branchId: $branchId, month: $month) { total lines { name amount } } }`
const OUT = `mutation($at: PlaceInput!, $id: ID!, $values: AssetLeavingInput!) { takeOutAsset(at: $at, id: $id, values: $values) }`
const UNDO = `mutation($at: PlaceInput!, $id: ID!) { undoAssetRun(at: $at, id: $id) }`
const ASSET = `query($at: PlaceInput!, $id: ID!) { asset(at: $at, id: $id) { writtenOff goneOn bookings { runId amount leaving undone } } }`
const LIST = `query($at: PlaceInput!, $gone: Boolean) { assets(at: $at, gone: $gone) { total rows { name cost writtenOff } } }`
const OVERVIEW = `query($at: PlaceInput!) { assetsOverview(at: $at) { count cost writtenOff runs { amount undone } } }`
const CHOICES = `query($at: PlaceInput!) { accountChoices(at: $at, purpose: assets) { id name } }`
const CLOSE = `mutation($at: PlaceInput!, $through: Day!) { closeBooks(at: $at, through: $through) }`
type Asset = {
  writtenOff: number
  goneOn: string | null
  bookings: { runId: string; amount: number; leaving: boolean; undone: boolean }[]
}

// A whole year that is over, whenever this runs.
const YEAR = Number(startOfFinancialYear(TODAY).slice(0, 4)) - 1
const START = `${YEAR}-04-01`
const DAYS = (Date.parse(`${YEAR + 1}-04-01`) - Date.parse(START)) / 86_400_000

/** At the end of that year, because income and expenses start again in the next one. */
const balanceOn = async (shop: Shop, name: string, on = `${YEAR + 1}-03-31`) => {
  const list = await shop.owner.browser.do<{ name: string; net: number }[]>(
    `query($at: PlaceInput!, $on: Day!) { accounts(at: $at, on: $on) { name net } }`,
    { at: shop.at, on }
  )
  return list.find((account) => account.name === name)!.net
}

const openAssets = async () => {
  const shop = await openShop()
  const choices = await shop.owner.browser.do<{ id: string; name: string }[]>(CHOICES, {
    at: shop.at,
  })
  const furniture = choices.find((one) => one.name === "Furniture and equipment")!.id
  return { shop, furniture, choices }
}
const helpers = ({ shop, furniture }: { shop: Shop; furniture: string }) => {
  const values = (name: string, more: object = {}) => ({
    name,
    number: "",
    note: "",
    branchId: shop.place.branchId("chennai"),
    accountId: furniture,
    usedFrom: START,
    cost: 1_000_000,
    residual: 0,
    method: "reducing",
    lifeMonths: null,
    rate: 1_000,
    opening: 0,
    openingOn: null,
    ...more,
  })
  const send = (query: string, more: object, person: Person = shop.owner) =>
    person.browser.send(query, { at: shop.at, ...more })
  const add = async (name: string, more: object = {}) =>
    (await send(SAVE, { values: values(name, more) })).data!.saveAsset as string
  const book = (month: string, branch = "chennai", person?: Person) =>
    send(BOOK, { branchId: shop.place.branchId(branch), month }, person)
  const preview = async (month: string, branch = "chennai") =>
    (await send(PREVIEW, { branchId: shop.place.branchId(branch), month })).data!
      .depreciationPreview as { total: number; lines: { name: string; amount: number }[] }
  const read = (id: string) => shop.owner.browser.do<Asset>(ASSET, { at: shop.at, id })
  const leave = (id: string, more: object = {}) =>
    send(OUT, {
      id,
      values: { date: `${YEAR + 1}-03-31`, how: "scrapped", price: 0, ...more },
    })
  return { values, send, add, book, preview, read, leave }
}

describe("depreciation", () => {
  let shop: Shop, choices: { name: string }[]
  let tools: ReturnType<typeof helpers>
  beforeAll(async () => {
    const opened = await openAssets()
    ;({ shop, choices } = opened)
    tools = helpers(opened)
  })

  it("offers only the organisation's own asset accounts", () => {
    const names = choices.map((one) => one.name)
    expect(names).toContain("Furniture and equipment")
    for (const own of ["Bank", "Inventory", "Accumulated depreciation", "Rent"])
      expect(names).not.toContain(own)
  })

  it("is booked until the end of a month, and never twice", async () => {
    const { add, book, preview, read } = tools
    const id = await add("Loom")
    // 10% of ₹10,000 a year, and September ends after 183 days.
    const half = Math.round((100_000 * 183) / DAYS)
    expect(await preview(`${YEAR}-09`)).toEqual({
      total: half,
      lines: [{ name: "Loom", amount: half }],
    })
    expect((await book(`${YEAR}-09`)).error).toBeUndefined()
    expect(await balanceOn(shop, "Depreciation")).toBe(half)
    expect(Math.abs(await balanceOn(shop, "Accumulated depreciation"))).toBe(half)
    expect((await book(`${YEAR}-09`)).error?.code).toBe("CONFLICT")
    expect((await book(`${YEAR}-06`)).error?.code).toBe("CONFLICT")
    // Two people press at the same moment.
    const both = await Promise.all([book(`${YEAR + 1}-03`), book(`${YEAR + 1}-03`)])
    expect(both.filter((answer) => answer.error).length).toBe(1)
    expect((await read(id)).writtenOff).toBe(100_000)
    expect(await balanceOn(shop, "Depreciation")).toBe(100_000)
  })

  it("can be undone, and then comes again", async () => {
    const { book, read, send } = tools
    const { rows } = (await send(LIST, {})).data!.assets as {
      rows: { name: string; writtenOff: number }[]
    }
    expect(rows).toMatchObject([{ name: "Loom", cost: 1_000_000, writtenOff: 100_000 }])
    const overview = (await send(OVERVIEW, {})).data!.assetsOverview as {
      runs: { amount: number }[]
    }
    expect(overview).toMatchObject({ count: 1, cost: 1_000_000, writtenOff: 100_000 })
    expect(overview.runs.length).toBe(2)
    const id = (
      await shop.owner.browser.do<{ rows: { id: string }[] }>(
        `query($at: PlaceInput!) { assets(at: $at) { rows { id } } }`,
        { at: shop.at }
      )
    ).rows[0].id
    // The older one first: the next booking brings what it took away.
    const { bookings } = await read(id)
    const first = bookings.at(-1)!
    expect((await send(UNDO, { id: first.runId })).error).toBeUndefined()
    expect((await send(UNDO, { id: first.runId })).error?.code).toBe("CONFLICT")
    expect(await balanceOn(shop, "Depreciation")).toBe(100_000 - first.amount)
    await book(`${YEAR + 1}-03`)
    expect(await balanceOn(shop, "Depreciation")).toBe(100_000)
    expect((await read(id)).writtenOff).toBe(100_000)
  })

  it("keeps the figures that are booked, but not the name", async () => {
    const { add, book, send, values, read } = tools
    const id = await add("Desk", { method: "straight", lifeMonths: 60, rate: null })
    await send(SAVE, { id, values: values("Desk", { residual: 5_000 }) })
    await book(`${YEAR + 1}-03`)
    const refused = await send(SAVE, { id, values: values("Desk", { cost: 900_000 }) })
    expect(refused.error?.code).toBe("CONFLICT")
    const renamed = await send(SAVE, {
      id,
      values: values("Big desk", { residual: 5_000, number: "D-1" }),
    })
    expect(renamed.error).toBeUndefined()
    const moved = values("Big desk", { branchId: shop.place.branchId("madurai") })
    expect((await send(SAVE, { id, values: moved })).error?.code).toBe("INVALID")
    expect((await read(id)).writtenOff).toBe(100_000)
  })

  it("refuses a month that is not over, and accounts that are not for assets", async () => {
    const { book, send, values } = tools
    expect((await book(TODAY.slice(0, 4) + "-12", "chennai")).error?.code).toBe(
      TODAY.slice(5) === "12-31" ? "CONFLICT" : "INVALID"
    )
    const wrong = values("Wrong", { accountId: shop.known.bank })
    expect((await send(SAVE, { values: wrong })).error?.code).toBe("INVALID")
  })
})

describe("an asset that leaves", () => {
  let shop: Shop
  let tools: ReturnType<typeof helpers>
  beforeAll(async () => {
    const opened = await openAssets()
    shop = opened.shop
    tools = helpers(opened)
  })
  const FURNITURE = "Furniture and equipment"

  it("is written off until that day, and the rest is a loss", async () => {
    const { add, leave, read, send, book } = tools
    const id = await add("Old printer", {
      opening: 200_000,
      openingOn: addDays(START, -1),
      usedFrom: "2020-04-01",
    })
    await book(`${YEAR}-09`)
    expect((await leave(id, { date: `${YEAR}-09-29` })).error?.code).toBe("INVALID")
    expect((await leave(id, { date: addDays(TODAY, 1) })).error?.code).toBe("INVALID")
    expect((await leave(id)).error).toBeUndefined()
    // 10% of the ₹8,000 that were left.
    expect(await balanceOn(shop, "Depreciation")).toBe(80_000)
    expect(Math.abs(await balanceOn(shop, "Profit or loss on assets"))).toBe(720_000)
    // Its cost and its ₹2,000 from before stand in the opening balances, which this shop has not.
    expect(Math.abs(await balanceOn(shop, FURNITURE))).toBe(1_000_000)
    expect(Math.abs(await balanceOn(shop, "Accumulated depreciation"))).toBe(200_000)
    expect((await leave(id)).error?.code).toBe("CONFLICT")
    const gone = (await send(LIST, { gone: true })).data!.assets as { total: number }
    expect(gone.total).toBe(1)

    // The run before it has to wait until the asset is back.
    const { bookings } = await read(id)
    const last = bookings.find((one) => one.leaving)!
    const before = bookings.find((one) => !one.leaving)!
    expect((await send(UNDO, { id: before.runId })).error?.code).toBe("CONFLICT")
    expect((await send(UNDO, { id: last.runId })).error).toBeUndefined()
    expect(await balanceOn(shop, "Profit or loss on assets")).toBe(0)
    expect(await balanceOn(shop, FURNITURE)).toBe(0)
    expect((await read(id)).goneOn).toBeNull()
    expect((await send(UNDO, { id: before.runId })).error).toBeUndefined()
    expect(await balanceOn(shop, "Depreciation")).toBe(0)
  })

  it("takes its price out of the sales when there is an invoice", async () => {
    const { add, leave } = tools
    const sales = Math.abs(await balanceOn(shop, "Sales"))
    const id = await add("Van")
    // ₹9,000 are left after the year, so ₹9,500 are ₹500 of profit.
    expect((await leave(id, { how: "invoiced", price: 950_000 })).error).toBeUndefined()
    expect(Math.abs(await balanceOn(shop, "Sales")) - sales).toBe(950_000)
    expect(Math.abs(await balanceOn(shop, "Profit or loss on assets"))).toBe(50_000)
  })

  it("brings its money into the account when there is none", async () => {
    const { add, leave } = tools
    const bank = await balanceOn(shop, "Bank")
    const id = await add("Chair")
    expect((await leave(id, { how: "money", price: 900_000 })).error?.code).toBe(
      "INVALID"
    )
    const sold = { how: "money", price: 900_000, accountId: shop.known.bank }
    expect((await leave(id, sold)).error).toBeUndefined()
    expect((await balanceOn(shop, "Bank")) - bank).toBe(900_000)
    // Nothing more than before: it went for exactly what it was worth.
    expect(Math.abs(await balanceOn(shop, "Profit or loss on assets"))).toBe(50_000)
  })
})

describe("who may", () => {
  it("follows the rights, the branch, the organisation and the closed books", async () => {
    const opened = await openAssets()
    const { shop } = opened
    const { add, book, send, values, leave, read } = helpers(opened)
    const clerk = await join(shop.place, "Accountant", "chennai", "Kavin Clerk")
    const manager = await join(shop.place, "Branch manager", "chennai", "Mani Manager")
    const sales = await join(shop.place, "Sales", "chennai", "Selvi Sales")
    const madurai = { branchId: shop.place.branchId("madurai") }
    const far = await add("Far loom", madurai)
    const near = await add("Near loom")

    // The clerk works in Chennai only.
    const seen = (await send(LIST, {}, clerk)).data!.assets as {
      rows: { name: string }[]
    }
    expect(seen.rows.map((row) => row.name)).toEqual(["Near loom"])
    expect((await send(ASSET, { id: far }, clerk)).error?.code).toBe("NOT_FOUND")
    expect((await book(`${YEAR}-09`, "madurai", clerk)).error?.code).toBe("NOT_ALLOWED")
    expect(
      (await send(SAVE, { values: values("X", madurai) }, clerk)).error
    ).toBeDefined()
    expect((await book(`${YEAR}-09`, "chennai", clerk)).error).toBeUndefined()

    expect((await send(LIST, {}, manager)).data).toBeTruthy()
    expect((await send(SAVE, { values: values("Mine") }, manager)).error?.code).toBe(
      "NOT_ALLOWED"
    )
    expect((await book(`${YEAR}-12`, "chennai", manager)).error?.code).toBe("NOT_ALLOWED")
    expect((await send(LIST, {}, sales)).error?.code).toBe("NOT_ALLOWED")

    const other = await createOrganisation("Asset Strangers")
    const ask = (query: string, more: object) =>
      other.owner.browser.send(query, { at: other.at, ...more })
    const { bookings } = await read(near)
    expect((await ask(ASSET, { id: near })).error?.code).toBe("NOT_FOUND")
    expect((await ask(UNDO, { id: bookings[0].runId })).error?.code).toBe("NOT_FOUND")
    expect(
      (await ask(OUT, { id: near, values: { date: TODAY, how: "scrapped", price: 0 } }))
        .error?.code
    ).toBe("NOT_FOUND")

    // Closed books take nothing more, and what is undone goes on today.
    await shop.owner.browser.do(CLOSE, { at: shop.at, through: `${YEAR + 1}-03-31` })
    expect((await book(`${YEAR + 1}-03`)).error?.code).toBe("CONFLICT")
    expect((await leave(near)).error?.code).toBe("CONFLICT")
    expect((await send(UNDO, { id: bookings[0].runId })).error).toBeUndefined()
    expect(Math.abs(await balanceOn(shop, "Depreciation", TODAY))).toBe(
      bookings[0].amount
    )
  })
})
