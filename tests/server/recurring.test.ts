import { beforeAll, describe, expect, it } from "vitest"
import { makeDueInvoices } from "@/server/modules/recurring/run"
import { addDays, addMonths, todayInIndia } from "@/shared/dates"
import { dueOn } from "@/shared/trade/recurring"
import { join } from "./browser"
import { openShop, type Shop } from "./trade"

const SET = `mutation($at: PlaceInput!, $sourceId: ID!, $every: Every!, $startsOn: Day!, $endsOn: Day) {
  setRecurring(at: $at, sourceId: $sourceId, every: $every, startsOn: $startsOn, endsOn: $endsOn) }`
const STOP = `mutation($at: PlaceInput!, $id: ID!) { stopRecurring(at: $at, id: $id) }`
const LIST = `query($at: PlaceInput!, $sourceId: ID) { recurringInvoices(at: $at, sourceId: $sourceId) {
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

    await makeDueInvoices(today)
    expect(await drafts()).toBe(1)
    await makeDueInvoices(addMonths(today, 2))
    expect(await drafts()).toBe(3)
    ;[schedule] = (await schedules()).rows
    expect(schedule).toMatchObject({ nextOn: addMonths(today, 3), problem: "" })

    await shop.owner.browser.do(STOP, { at: shop.at, id: schedule.id })
    await makeDueInvoices(addMonths(today, 6))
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
    await makeDueInvoices(addDays(today, 60))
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
