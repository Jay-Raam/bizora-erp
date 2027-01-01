import { beforeAll, describe, expect, it } from "vitest"
import { makeDueCopies } from "@/server/modules/recurring/run"
import { addDays, addMonths, todayInIndia } from "@/shared/dates"
import { dueOn } from "@/shared/trade/recurring"
import { join, superuser } from "./browser"
import { lineOf, openShop, SUBMIT, type Shop } from "./trade"

const SET = `mutation($at: PlaceInput!, $sourceId: ID!, $every: Every!, $startsOn: Day!, $endsOn: Day) {
  setRecurring(at: $at, sourceId: $sourceId, every: $every, startsOn: $startsOn, endsOn: $endsOn) }`
const STOP = `mutation($at: PlaceInput!, $id: ID!) { stopRecurring(at: $at, id: $id) }`
const LIST = `query($at: PlaceInput!, $sourceId: ID) { recurringInvoices(at: $at, kind: invoice, sourceId: $sourceId) {
  rows { id nextOn active lastId problem total } total } }`

type Schedules = {
  rows: {
    id: string
    nextOn: string
    active: boolean
    lastId: string | null
    problem: string
  }[]
  total: number
}

const today = todayInIndia()
let shop: Shop
let invoice: string

const schedules = () =>
  shop.owner.browser.do<Schedules>(LIST, { at: shop.at, sourceId: invoice })
const drafts = async () =>
  (
    await shop.owner.browser.do<{ total: number }>(
      `query($at: PlaceInput!) { documents(at: $at, kind: invoice, view: draft) { total } }`,
      { at: shop.at }
    )
  ).total

beforeAll(async () => {
  shop = await openShop()
  await shop.buy(shop.known.saree, 20, 100_000)
  invoice = (await shop.sell(shop.known.saree, 2, 200_000)).id
})

describe("a repeating invoice", () => {
  it("keeps the day of the month, even after a short month", () => {
    expect([0, 1, 2].map((made) => dueOn("2026-01-31", "month", made))).toEqual([
      "2026-01-31",
      "2026-02-28",
      "2026-03-31",
    ])
    expect(dueOn("2026-04-01", "week", 2)).toBe("2026-04-15")
    expect(dueOn("2026-04-01", "quarter", 1)).toBe("2026-07-01")
  })

  it("writes a draft at once when its day is today, and the next ones later", async () => {
    await shop.owner.browser.do(SET, {
      at: shop.at,
      sourceId: invoice,
      every: "month",
      startsOn: today,
    })
    let [schedule] = (await schedules()).rows
    expect(schedule.nextOn).toBe(addMonths(today, 1))
    expect(await drafts()).toBe(1)
    const draft = await shop.document(schedule.lastId!)
    expect(draft.status).toBe("draft")
    expect(draft.total).toBe((await shop.document(invoice)).total)
    // The invoice that is copied stays as it was.
    expect((await shop.document(invoice)).status).toBe("open")

    await makeDueCopies(today)
    expect(await drafts()).toBe(1)
    await makeDueCopies(addMonths(today, 2))
    expect(await drafts()).toBe(3)
    ;[schedule] = (await schedules()).rows
    expect(schedule).toMatchObject({ nextOn: addMonths(today, 3), problem: "" })

    await shop.owner.browser.do(STOP, { at: shop.at, id: schedule.id })
    await makeDueCopies(addMonths(today, 6))
    expect(await drafts()).toBe(3)
    expect((await schedules()).rows[0].active).toBe(false)
  })

  it("ends after its last day", async () => {
    const before = await drafts()
    await shop.owner.browser.do(SET, {
      at: shop.at,
      sourceId: invoice,
      every: "week",
      startsOn: today,
      endsOn: addDays(today, 10),
    })
    await makeDueCopies(addDays(today, 60))
    expect(await drafts()).toBe(before + 2)
    expect((await schedules()).rows[0].active).toBe(false)
  })

  it("is only for those who may write invoices, and only for issued ones", async () => {
    const values = { at: shop.at, sourceId: invoice, every: "month", startsOn: today }
    const reader = await join(shop.place, "Viewer", "chennai")
    const refused = await reader.browser.send(SET, values)
    expect(refused.error?.code).toBe("NOT_ALLOWED")
    const old = await shop.owner.browser.send(SET, {
      ...values,
      startsOn: addDays(today, -90),
    })
    expect(old.error?.field).toBe("startsOn")
    const [draft] = (
      await shop.owner.browser.do<{ rows: { id: string }[] }>(
        `query($at: PlaceInput!) { documents(at: $at, kind: invoice, view: draft) { rows { id } } }`,
        { at: shop.at }
      )
    ).rows
    const early = await shop.owner.browser.send(SET, { ...values, sourceId: draft.id })
    expect(early.error?.code).toBe("CONFLICT")
  })
})

describe("a repeating bill", () => {
  const BILLS = `query($at: PlaceInput!, $sourceId: ID) { recurringInvoices(at: $at, kind: bill, sourceId: $sourceId) {
    rows { id nextOn active lastId problem total } total } }`
  const bills = (sourceId: string | null = null, person = shop.owner) =>
    person.browser.do<Schedules>(BILLS, { at: shop.at, sourceId })
  const TDS = `query($at: PlaceInput!, $id: ID!) { document(at: $at, id: $id) { tdsKind tds } }`
  const rent = (more: object = {}) =>
    shop.issue(
      "bill",
      shop.values(
        shop.known.vendor,
        [lineOf(null, 1, 6_000_000, { description: "Shop rent" })],
        { tdsKind: "rentBuilding", ...more }
      )
    )
  const repeat = (sourceId: string, startsOn = today, person = shop.owner) =>
    person.browser.send(SET, { at: shop.at, sourceId, every: "month", startsOn })

  it("writes a draft for each month, with its tax, and without the vendor's number", async () => {
    const { id } = await rent()
    expect((await repeat(id)).error).toBeUndefined()
    await makeDueCopies(addMonths(today, 1))
    const [schedule] = (await bills(id)).rows
    expect(schedule).toMatchObject({
      nextOn: addMonths(today, 2),
      active: true,
      problem: "",
    })
    const draft = await shop.document(schedule.lastId!)
    expect(draft).toMatchObject({ kind: "bill", status: "draft", reference: "" })
    expect(draft.total).toBe((await shop.document(id)).total)
    // The tax of a month is that of its own rent.
    expect(
      await shop.owner.browser.do(TDS, { at: shop.at, id: schedule.lastId })
    ).toEqual({ tdsKind: "rentBuilding", tds: 600_000 })
    // It goes into the books only when somebody has the vendor's bill.
    const early = await shop.owner.browser.send(SUBMIT, {
      at: shop.at,
      id: schedule.lastId,
    })
    expect(early.error?.field).toBe("reference")
  })

  it("stands in its own list, apart from the invoices", async () => {
    const invoices = await shop.owner.browser.do<Schedules>(LIST, { at: shop.at })
    const ids = new Set(invoices.rows.map((row) => row.id))
    const own = (await bills()).rows
    expect(own.length).toBeGreaterThan(0)
    expect(own.some((row) => ids.has(row.id))).toBe(false)
  })

  it("keeps to the rights for bills, also on the day of the draft", async () => {
    const { id } = await rent()
    const seller = await join(shop.place, "Sales", "chennai", "Selva")
    expect((await repeat(id, today, seller)).error?.code).toMatch(/NOT_FOUND|NOT_ALLOWED/)
    const clerk = await join(shop.place, "Accountant", "chennai", "Kavin")
    expect((await repeat(id, addDays(today, 5), clerk)).error).toBeUndefined()
    const [schedule] = (await bills(id)).rows
    const stop = await seller.browser.send(STOP, { at: shop.at, id: schedule.id })
    expect(stop.error?.code).toMatch(/NOT_FOUND|NOT_ALLOWED/)
    // Whoever set it up loses the right before the day comes.
    await superuser((client) =>
      client.query(
        "update role_assignments set role_id = (select id from roles where org_id = role_assignments.org_id and name = 'Viewer') where user_id = $1",
        [clerk.id]
      )
    )
    await makeDueCopies(addDays(today, 5))
    const [failed] = (await bills(id)).rows
    expect(failed.lastId).toBeNull()
    expect(failed.problem).toContain("may no longer write bills here")
  })
})
