import { describe, expect, it } from "vitest"
import { counterTotals, likelyCash, payableOf } from "@/shared/trade/counter"

describe("what a customer pays", () => {
  it("is a whole rupee in cash, and exact otherwise", () => {
    expect(payableOf(56_649, "cash")).toBe(56_600)
    expect(payableOf(56_650, "cash")).toBe(56_700)
    expect(payableOf(56_649, "upi")).toBe(56_649)
    expect(payableOf(30, "cash")).toBe(100)
    expect(payableOf(0, "cash")).toBe(0)
  })
  it("adds up with GST and a discount", () => {
    const lines = [
      { quantity: 2_000, rate: 50_000, gstRate: 500 },
      { quantity: 1_000, rate: 10_000, gstRate: 1800 },
    ]
    expect(counterTotals(lines, 1_000, true)).toEqual({
      lines: [94_500, 10_620],
      taxable: 99_000,
      cgst: 3_060,
      sgst: 3_060,
      total: 105_120,
    })
    // A branch without a GSTIN charges none.
    expect(counterTotals(lines, 0, false).total).toBe(110_000)
  })
  it("offers the notes that people hand over", () => {
    expect(likelyCash(56_600)).toEqual([56_600, 57_000, 60_000, 100_000, 200_000])
    expect(likelyCash(50_000)).toEqual([50_000, 60_000, 200_000])
  })
})
