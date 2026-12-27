import { describe, expect, it } from "vitest"
import {
  addAmounts,
  documentNumber,
  gstRatesOn,
  lastDayToReduceGst,
  lineAmounts,
} from "@/shared/gst"
import { toPaise } from "@/shared/money"
import { postingsOf, swapSides } from "@/server/modules/documents/posting.rules"
import { balanceBranches } from "@/server/modules/ledger/ledger.rules"
import { addStock, takeStock, takeStockAtCost } from "@/server/modules/stock/stock.rules"

const line = { quantity: 10_000, rate: toPaise(1000), discount: 1000, gstRate: 1800 }

describe("GST", () => {
  it("splits into CGST and SGST inside one state", () => {
    expect(lineAmounts(line, false)).toEqual({
      taxable: toPaise(9000),
      cgst: toPaise(810),
      sgst: toPaise(810),
      igst: 0,
    })
  })
  it("uses IGST between states, with the same total", () => {
    expect(lineAmounts(line, true)).toMatchObject({
      cgst: 0,
      sgst: 0,
      igst: toPaise(1620),
    })
  })
  it("halves odd rates exactly", () => {
    // 0.25% of ₹8,000 is ₹20, so each half is ₹10.
    expect(
      lineAmounts({ ...line, rate: toPaise(800), discount: 0, gstRate: 25 }, false)
    ).toMatchObject({
      cgst: toPaise(10),
      sgst: toPaise(10),
    })
  })
  it("adds the lines up exactly", () => {
    const total = addAmounts([
      lineAmounts(line, false),
      lineAmounts({ ...line, gstRate: 500 }, false),
    ])
    expect(total.tax).toBe(total.cgst + total.sgst + total.igst)
    expect(total.taxable).toBe(toPaise(18_000))
  })
  it("knows the rates of each day", () => {
    expect(gstRatesOn("2025-09-21")).toContain(1200)
    expect(gstRatesOn("2025-09-21")).not.toContain(4000)
    expect(gstRatesOn("2025-09-22")).not.toContain(2800)
    expect(gstRatesOn("2026-12-23")).toEqual([0, 25, 300, 500, 1800, 4000])
  })
  it("lets a note reduce tax until 30 November after the financial year", () => {
    expect(lastDayToReduceGst("2026-04-01")).toBe("2027-11-30")
    expect(lastDayToReduceGst("2026-03-31")).toBe("2026-11-30")
  })
  it("keeps invoice numbers within 16 characters", () => {
    expect(documentNumber("CHN", "2026-12-23", "", 7)).toBe("CHN/2627/0007")
    expect(documentNumber("ABCDE", "2026-12-23", "C", 9999)).toHaveLength(16)
    expect(() => documentNumber("ABCDE", "2026-12-23", "C", 10_000)).toThrow()
  })
})

describe("stock at average cost", () => {
  it("averages what comes in and takes it out at that cost", () => {
    const level = addStock({ quantity: 10_000, value: 1000 }, 10_000, 3000)
    expect(takeStock(level, 5000)).toEqual({
      level: { quantity: 15_000, value: 3000 },
      cost: 1000,
    })
  })
  it("leaves nothing behind when the last piece goes", () => {
    let level = { quantity: 3000, value: 100 }
    let cost = 0
    for (let piece = 0; piece < 3; piece++) {
      const taken = takeStock(level, 1000)!
      level = taken.level
      cost += taken.cost
    }
    expect(level).toEqual({ quantity: 0, value: 0 })
    expect(cost).toBe(100)
  })
  it("never goes below zero", () => {
    expect(takeStock({ quantity: 1000, value: 50 }, 1001)).toBeNull()
    expect(takeStockAtCost({ quantity: 1000, value: 50 }, 1000, 60)).toBeNull()
    // Value without goods would be wrong too.
    expect(takeStockAtCost({ quantity: 1000, value: 50 }, 1000, 40)).toBeNull()
  })
})

describe("what documents do to the books", () => {
  const facts = {
    reverseCharge: false,
    claimsTax: true,
    total: 11_800,
    lines: [
      {
        taxable: 10_000,
        cgst: 900,
        sgst: 900,
        igst: 0,
        cost: 6000,
        movesStock: true,
        accountId: null,
      },
    ],
  }
  const total = (
    postings: { debit: number; credit: number }[],
    side: "debit" | "credit"
  ) => postings.reduce((sum, posting) => sum + posting[side], 0)

  it("balances every kind of sale and purchase", () => {
    for (const side of ["sales", "purchases"] as const) {
      for (const claimsTax of [true, false]) {
        const postings = postingsOf({ ...facts, side, claimsTax })
        expect(total(postings, "debit")).toBe(total(postings, "credit"))
      }
    }
    const reversed = postingsOf({
      ...facts,
      side: "purchases",
      reverseCharge: true,
      total: 10_000,
    })
    expect(total(reversed, "debit")).toBe(total(reversed, "credit"))
    expect(reversed).toContainEqual({ account: "reverse_charge", debit: 0, credit: 1800 })
  })
  it("puts tax that cannot be claimed into the cost", () => {
    expect(postingsOf({ ...facts, side: "purchases", claimsTax: false })).toContainEqual({
      account: "inventory",
      debit: 11_800,
      credit: 0,
    })
  })
  it("swaps the sides for a note", () => {
    expect(swapSides(postingsOf({ ...facts, side: "sales" }))).toContainEqual({
      account: "receivables",
      debit: 0,
      credit: 11_800,
    })
  })
  it("balances each branch when one pays for another", () => {
    const lines = balanceBranches(
      [
        { accountId: "bank", branchId: "a", debit: 0, credit: 500, note: "" },
        { accountId: "payables", branchId: "b", debit: 500, credit: 0, note: "" },
      ],
      "a",
      "between"
    )
    expect(lines).toHaveLength(4)
    for (const branch of ["a", "b"]) {
      const own = lines.filter((entry) => entry.branchId === branch)
      expect(total(own, "debit")).toBe(total(own, "credit"))
    }
    expect(lines).toContainEqual({
      accountId: "between",
      branchId: "a",
      debit: 500,
      credit: 0,
      note: "",
    })
  })
})
