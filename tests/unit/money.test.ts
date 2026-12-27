import { describe, expect, it } from "vitest"
import { addDays, daysBetween, startOfWeek } from "@/shared/dates"
import {
  amountInWords,
  formatMoneyShort,
  formatQuantity,
  multiplyByQuantity,
  parseQuantity,
  percentOf,
  shareOf,
  toPaise,
} from "@/shared/money"

describe("money", () => {
  it("stays exact where floating point would not", () => {
    expect(toPaise(0.1) + toPaise(0.2)).toBe(toPaise(0.3))
    expect(multiplyByQuantity(toPaise(19.99), 3000)).toBe(5997)
  })
  it("rounds half away from zero", () => {
    expect(percentOf(50, 100)).toBe(1)
    expect(percentOf(-50, 100)).toBe(-1)
    expect(multiplyByQuantity(333, 500)).toBe(167)
  })
  it("stays exact for very large amounts", () => {
    expect(multiplyByQuantity(9_999_999_999_99, 999_999)).toBe(999998999999000)
  })
  it("writes lakhs and crores", () => {
    expect(formatMoneyShort(toPaise(1240000))).toBe("₹12.4\u00a0L")
    expect(formatMoneyShort(toPaise(-20000000))).toBe("-₹2\u00a0Cr")
  })
})

describe("quantities", () => {
  it("reads three decimals exactly", () => {
    expect(parseQuantity("12.375")).toBe(12_375)
    expect(parseQuantity("1,200")).toBe(1_200_000)
    expect(parseQuantity("0.1")).toBe(100)
  })
  it("refuses what is not a quantity", () => {
    for (const text of ["", "-1", "1.2345", "abc", "1e5", "99999999"])
      expect(parseQuantity(text)).toBeNull()
  })
  it("writes them without needless zeros", () => {
    expect(formatQuantity(5000)).toBe("5")
    expect(formatQuantity(12_375)).toBe("12.375")
  })
  it("shares an amount without losing a paisa over all the parts", () => {
    const parts = [1, 2, 3].map(
      (part) => shareOf(100, part, 3) - shareOf(100, part - 1, 3)
    )
    expect(parts.reduce((total, part) => total + part)).toBe(100)
  })
})

describe("amounts in words", () => {
  it("uses lakhs and crores", () => {
    expect(amountInWords(toPaise(118_000))).toBe("One Lakh Eighteen Thousand Rupees Only")
    expect(amountInWords(toPaise(1_00_00_001.5))).toBe(
      "One Crore One Rupees and Fifty Paise Only"
    )
    expect(amountInWords(5)).toBe("Five Paise Only")
    expect(amountInWords(0)).toBe("Zero Rupees Only")
  })
})

describe("dates", () => {
  it("adds days across months, years and leap days", () => {
    expect(addDays("2026-12-23", 10)).toBe("2027-01-02")
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29")
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28")
  })
  it("counts the days between two dates", () => {
    expect(daysBetween("2026-12-23", "2027-01-02")).toBe(10)
    expect(daysBetween("2026-12-23", "2026-12-20")).toBe(-3)
  })
  it("starts weeks on Monday", () => {
    expect(startOfWeek("2026-12-23")).toBe("2026-12-21")
    expect(startOfWeek("2026-12-21")).toBe("2026-12-21")
    expect(startOfWeek("2026-12-27")).toBe("2026-12-21")
  })
})
