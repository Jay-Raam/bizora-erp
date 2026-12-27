import { beforeAll, describe, expect, it } from "vitest"
import { todayInIndia } from "@/shared/dates"
import { join } from "./browser"
import { openShop, type Shop } from "./trade"

const BUDGET = `query($at: PlaceInput!, $branchId: ID!, $month: String!) { budget(at: $at, branchId: $branchId, month: $month) { accountId name type amount } }`
const SAVE_BUDGET = `mutation($at: PlaceInput!, $branchId: ID!, $month: String!, $lines: [BudgetAmount!]!, $restOfYear: Boolean!) {
  saveBudget(at: $at, branchId: $branchId, month: $month, lines: $lines, restOfYear: $restOfYear) }`
const REPORT = `query($at: PlaceInput!, $request: ReportInput!) { report(at: $at, request: $request) { tables { rows { kind cells } } } }`

type Line = { accountId: string; name: string; type: string; amount: number }

const month = todayInIndia().slice(0, 7)
let shop: Shop
let branchId: string

const lines = (of = month) =>
  shop.owner.browser.do<Line[]>(BUDGET, { at: shop.at, branchId, month: of })

beforeAll(async () => {
  shop = await openShop()
  branchId = shop.place.branchId("chennai")
  await shop.buy(shop.known.saree, 10, 100_000)
  await shop.sell(shop.known.saree, 2, 200_000)
})

describe("a budget", () => {
  it("is set for a month and compared with what happened", async () => {
    const sales = (await lines()).find((line) => line.name === "Sales")!
    expect(sales).toMatchObject({ type: "income", amount: 0 })
    await shop.owner.browser.do(SAVE_BUDGET, {
      at: shop.at,
      branchId,
      month,
      lines: [{ accountId: sales.accountId, amount: 800_000 }],
      restOfYear: false,
    })
    expect((await lines()).find((line) => line.name === "Sales")!.amount).toBe(800_000)

    const report = await shop.owner.browser.do<{
      tables: { rows: { kind: string; cells: unknown[] }[] }[]
    }>(REPORT, {
      at: shop.at,
      request: { id: "budget", from: `${month}-01`, to: todayInIndia(), view: "one" },
    })
    const row = report.tables[0].rows.find((entry) => entry.cells[0] === "Sales")!
    expect(row.cells.slice(1)).toEqual([800_000, 400_000, 400_000, "50%"])
  })

  it("can be repeated to the end of the financial year", async () => {
    const sales = (await lines()).find((line) => line.name === "Sales")!
    await shop.owner.browser.do(SAVE_BUDGET, {
      at: shop.at,
      branchId,
      month: "2026-02",
      lines: [{ accountId: sales.accountId, amount: 500_000 }],
      restOfYear: true,
    })
    const amountIn = async (of: string) =>
      (await lines(of)).find((line) => line.name === "Sales")!.amount
    expect(await amountIn("2026-03")).toBe(500_000)
    // April starts the next financial year.
    expect(await amountIn("2026-04")).toBe(0)
  })

  it("can be changed only with the right", async () => {
    const reader = await join(shop.place, "Viewer", "chennai")
    const reply = await reader.browser.send(SAVE_BUDGET, {
      at: shop.at,
      branchId,
      month,
      lines: [],
      restOfYear: false,
    })
    expect(reply.error?.code).toBe("NOT_ALLOWED")
  })
})
