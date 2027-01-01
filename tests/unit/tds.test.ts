import { describe, expect, it } from "vitest"
import {
  panOf,
  tdsCode,
  tdsDueOn,
  tdsPeriod,
  tdsRate,
  tdsReturnDueOn,
  workOutTds,
  type TdsKind,
} from "@/shared/tds"

const COMPANY = "AAACB1234C"
const PERSON = "ABCPK1234F"
const rupees = (amount: number) => amount * 100
const taxOf = (
  kind: TdsKind,
  amount: number,
  before: [amount: number, taxed: number] = [0, 0],
  pan: string | null = COMPANY
) => {
  const { base, tax } = workOutTds(
    kind,
    { amount: rupees(amount), total: rupees(amount * 1.18), pan },
    { amount: rupees(before[0]), taxed: rupees(before[1]) }
  )
  return [base / 100, tax / 100]
}

describe("tax held back from a vendor", () => {
  it("starts only above the limit, and not on it", () => {
    expect(taxOf("professional", 50_000)).toEqual([0, 0])
    expect(taxOf("professional", 50_001)).toEqual([50_001, 5_000])
    expect(taxOf("commission", 20_000)).toEqual([0, 0])
    expect(taxOf("director", 100)).toEqual([100, 10])
  })

  it("catches up for earlier bills, once", () => {
    expect(taxOf("professional", 20_000, [40_000, 0])).toEqual([60_000, 6_000])
    expect(taxOf("professional", 20_000, [60_000, 60_000])).toEqual([20_000, 2_000])
  })

  it("looks at each bill of a contractor, and at the year", () => {
    expect(taxOf("contractor", 30_000)).toEqual([0, 0])
    expect(taxOf("contractor", 40_000)).toEqual([40_000, 800])
    // 25,000 was below and 40,000 was taxed. With this one the year is above a lakh.
    expect(taxOf("contractor", 40_000, [65_000, 40_000])).toEqual([65_000, 1_300])
  })

  it("is less for a contractor who is a person or a family", () => {
    expect(taxOf("contractor", 40_000, [0, 0], PERSON)).toEqual([40_000, 400])
    expect(tdsRate("contractor", "ABCHK1234F")).toBe(100)
    expect(tdsRate("professional", PERSON)).toBe(1000)
    expect([tdsCode("contractor", PERSON), tdsCode("contractor", COMPANY)]).toEqual([
      "1023",
      "1024",
    ])
  })

  it("is on goods only for what is above 50 lakh", () => {
    expect(taxOf("goods", 5_000_000)).toEqual([0, 0])
    expect(taxOf("goods", 1_000_000, [4_500_000, 0])).toEqual([500_000, 500])
    expect(taxOf("goods", 1_000_000, [5_500_000, 500_000])).toEqual([1_000_000, 1_000])
  })

  it("is much more without a PAN", () => {
    expect(taxOf("professional", 60_000, [0, 0], null)).toEqual([60_000, 12_000])
    expect(tdsRate("contractor", null)).toBe(2000)
    expect(tdsRate("goods", null)).toBe(500)
  })

  it("is never more than the bill, and the rest is left for the next one", () => {
    const { base, tax } = workOutTds(
      "professional",
      { amount: rupees(1_000), total: rupees(1_000), pan: COMPANY },
      { amount: rupees(50_000), taxed: 0 }
    )
    expect([base / 100, tax / 100]).toEqual([10_000, 1_000])
  })

  it("counts rent by the month and the others by the financial year", () => {
    expect(tdsPeriod("rentBuilding", "2028-02-10")).toEqual({
      from: "2028-02-01",
      to: "2028-02-29",
    })
    expect(tdsPeriod("professional", "2027-01-01")).toEqual({
      from: "2026-04-01",
      to: "2027-03-31",
    })
  })
})

describe("the days of the tax", () => {
  it("are the 7th of the next month, and 30 April for March", () => {
    expect(tdsDueOn("2026-12")).toBe("2027-01-07")
    expect(tdsDueOn("2027-03")).toBe("2027-04-30")
    expect([1, 2, 3, 4].map((quarter) => tdsReturnDueOn(2026, quarter))).toEqual([
      "2026-07-31",
      "2026-10-31",
      "2027-01-31",
      "2027-05-31",
    ])
  })
})

it("the PAN comes out of a GSTIN when there is one", () => {
  expect(panOf("33AAACB1234C1Z5", PERSON)).toBe(COMPANY)
  expect(panOf(null, PERSON)).toBe(PERSON)
  expect(panOf(null, "")).toBeNull()
})
