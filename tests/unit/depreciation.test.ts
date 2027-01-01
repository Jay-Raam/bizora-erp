import { describe, expect, it } from "vitest"
import { assetFormSchema, assetSchema } from "@/shared/accounting/asset.schema"
import { writtenOffBy, yearsOf, type Depreciated } from "@/shared/accounting/depreciation"

const asset = (more: Partial<Depreciated> = {}): Depreciated => ({
  cost: 3_650_000,
  residual: 0,
  usedFrom: "2026-04-01",
  method: "straight",
  lifeMonths: 120,
  rate: null,
  opening: 0,
  openingOn: null,
  ...more,
})

describe("the same each year", () => {
  it("goes by days, and ends exactly at what it is worth at the end", () => {
    expect(writtenOffBy(asset(), "2026-03-31")).toBe(0)
    // Ten years with three leap days are 3,653 days.
    expect(writtenOffBy(asset(), "2026-04-01")).toBe(999)
    expect(writtenOffBy(asset(), "2027-03-31")).toBe(364_700)
    expect(writtenOffBy(asset(), "2036-03-31")).toBe(3_650_000)
    expect(writtenOffBy(asset({ residual: 50_000 }), "2050-01-01")).toBe(3_600_000)
  })

  it("spreads what is left over the rest of its life", () => {
    const old = asset({ opening: 1_000_000, openingOn: "2031-03-31" })
    expect(writtenOffBy(old, "2030-01-01")).toBe(1_000_000)
    // 2,650,000 over 1,827 days, and 366 of them in the year to March 2032.
    expect(writtenOffBy(old, "2032-03-31")).toBe(1_530_870)
    expect(writtenOffBy(old, "2036-03-31")).toBe(3_650_000)
    // Its life was over already.
    const over = asset({ opening: 1_000_000, openingOn: "2037-03-31" })
    expect(writtenOffBy(over, "2037-04-01")).toBe(3_650_000)
  })
})

describe("a percentage of what is left", () => {
  const machine = asset({
    cost: 10_000_000,
    usedFrom: "2026-10-01",
    method: "reducing",
    lifeMonths: null,
    rate: 1_810,
  })
  it("takes a part of the first year, then the rate on the rest", () => {
    // 182 of 365 days.
    expect(writtenOffBy(machine, "2027-03-31")).toBe(902_521)
    expect(writtenOffBy(machine, "2028-03-31")).toBe(902_521 + 1_646_644)
  })
  it("stops at what it is worth at the end", () => {
    const last = { ...machine, residual: 9_500_000 }
    expect(writtenOffBy(last, "2027-03-31")).toBe(500_000)
    expect(yearsOf(last)).toEqual([
      { from: "2026-10-01", to: "2027-03-31", amount: 500_000, left: 9_500_000 },
    ])
  })
})

it("never goes back, whatever the day", () => {
  for (const one of [
    asset({ residual: 123 }),
    asset({ method: "reducing", rate: 6_316, lifeMonths: null, usedFrom: "2026-01-31" }),
  ]) {
    let before = 0
    for (
      let day = Date.parse("2026-01-01");
      day < Date.parse("2030-01-01");
      day += 864e5
    ) {
      const now = writtenOffBy(one, new Date(day).toISOString().slice(0, 10))
      expect(now).toBeGreaterThanOrEqual(before)
      before = now
    }
  }
})

it("adds up to the whole over the years", () => {
  const years = yearsOf(asset({ usedFrom: "2026-10-01", lifeMonths: 36 }))
  expect(years.map((year) => year.to.slice(0, 4))).toEqual([
    "2027",
    "2028",
    "2029",
    "2030",
  ])
  expect(years.reduce((total, year) => total + year.amount, 0)).toBe(3_650_000)
  expect(years.at(-1)!.left).toBe(0)
})

describe("the form", () => {
  const typed = {
    name: "Lathe",
    number: "",
    note: "",
    branchId: "0197f3a0-0000-7000-8000-000000000001",
    accountId: "0197f3a0-0000-7000-8000-000000000002",
    usedFrom: "2026-04-01",
    method: "straight" as const,
    cost: "1,00,000",
    residual: "",
    life: "15",
    percent: "",
    opening: "",
    openingOn: "",
  }
  const problems = (more: object) =>
    assetFormSchema
      .safeParse({ ...typed, ...more })
      .error?.issues.map(({ path }) => path[0])
  it("turns years into months and keeps only its own method", () => {
    expect(assetFormSchema.parse({ ...typed, percent: "18.1" })).toMatchObject({
      cost: 10_000_000,
      lifeMonths: 180,
      rate: null,
      openingOn: null,
    })
    expect(
      assetFormSchema.parse({ ...typed, method: "reducing", percent: "18.1" })
    ).toMatchObject({ lifeMonths: null, rate: 1_810 })
  })
  it("says at which box something is wrong", () => {
    expect(problems({ life: "" })).toEqual(["life"])
    // All of them at once, and not one after the other.
    expect(problems({ name: "", accountId: "", cost: "", life: "" })?.toSorted()).toEqual(
      ["accountId", "cost", "life", "name"]
    )
    expect(problems({ cost: "much" })).toEqual(["cost"])
    expect(problems({ method: "reducing" })).toEqual(["percent"])
    expect(problems({ residual: "100000" })).toEqual(["residual"])
    expect(problems({ opening: "5" })).toEqual(["openingOn"])
    expect(problems({ opening: "5", openingOn: "2026-03-31" })).toEqual(["openingOn"])
    expect(problems({ opening: "100001", openingOn: "2026-05-01" })).toEqual(["opening"])
    expect(problems({ usedFrom: "1066-01-01" })).toEqual(["usedFrom"])
  })
  it("is checked again by the API", () => {
    expect(assetSchema.safeParse({ ...typed, cost: 0 }).success).toBe(false)
  })
})
