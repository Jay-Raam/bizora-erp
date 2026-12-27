import { beforeAll, expect, it } from "vitest"
import { addDays, startOfWeek } from "@/shared/dates"
import { TODAY } from "./browser"
import { lineOf, openShop, PAY, type Shop } from "./trade"

const MONEY = `query($at: PlaceInput!) { moneyAhead(at: $at) {
  inBank toReceive toPay lateInvoices { amount count } lateBills { amount count }
  weeks { start moneyIn moneyOut balance } } }`
const DUE = `query($at: PlaceInput!, $week: Day!) { dueInWeek(at: $at, week: $week) { id open } }`

type Money = {
  inBank: number
  toReceive: number
  toPay: number
  lateInvoices: { amount: number; count: number }
  lateBills: { amount: number; count: number }
  weeks: { start: string; moneyIn: number; moneyOut: number; balance: number }[]
}

let shop: Shop
beforeAll(async () => {
  shop = await openShop()
})

it("shows what is due by week, late bills now and late invoices never", async () => {
  const { customer, vendor, stitching } = shop.known
  const lines = (rate: number) => [lineOf(stitching, 1, rate)]
  const at = (date: string, dueDate: string) => ({ date, dueDate })
  const nextWeek = addDays(startOfWeek(TODAY), 8)
  const old = addDays(TODAY, -30)

  const paid = await shop.issue(
    "invoice",
    shop.values(customer, lines(100_000), at(old, old))
  )
  await shop.owner.browser.do(PAY, {
    at: shop.at,
    kind: "received",
    values: shop.payment(customer, 105_000, [{ documentId: paid.id, amount: 105_000 }]),
  })
  await shop.issue(
    "invoice",
    shop.values(customer, lines(10_000), at(old, addDays(TODAY, -1)))
  )
  const soon = await shop.issue(
    "invoice",
    shop.values(customer, lines(20_000), at(TODAY, nextWeek))
  )
  const late = await shop.issue(
    "bill",
    shop.values(vendor, lines(30_000), at(old, addDays(TODAY, -1)))
  )
  await shop.issue("bill", shop.values(vendor, lines(40_000), at(TODAY, nextWeek)))

  const money = await shop.owner.browser.do<Money>(MONEY, { at: shop.at })
  expect(money).toMatchObject({
    inBank: 105_000,
    toReceive: 31_500,
    toPay: 73_500,
    lateInvoices: { amount: 10_500, count: 1 },
    lateBills: { amount: 31_500, count: 1 },
  })
  expect(money.weeks.slice(0, 2)).toMatchObject([
    { start: startOfWeek(TODAY), moneyIn: 0, moneyOut: 31_500, balance: 73_500 },
    { moneyIn: 21_000, moneyOut: 42_000, balance: 52_500 },
  ])

  // The list under the chart explains the same amounts.
  const due = (week: string) =>
    shop.owner.browser.do<{ id: string; open: number }[]>(DUE, { at: shop.at, week })
  expect(await due(TODAY)).toEqual([{ id: late.id, open: 31_500 }])
  expect((await due(nextWeek)).map((row) => row.id)).toContain(soon.id)
})
