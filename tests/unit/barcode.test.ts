import { describe, expect, it } from "vitest"
import {
  barcodeSchema,
  barsOf,
  checkDigit,
  code128Values,
  isEan13,
  ownBarcode,
  sameBarcodes,
} from "@/shared/trade/barcode"

/** Reads the widths of bars and gaps, as a scanner sees them. */
const widths = (bars: string) => [...bars.matchAll(/1+|0+/g)].map(([part]) => part.length)

describe("the numbers on goods", () => {
  it("knows the last digit", () => {
    expect(checkDigit("590123412345")).toBe(7)
    expect(checkDigit("890123456789")).toBe(0)
    expect(isEan13("5901234123457")).toBe(true)
    expect(isEan13("5901234123458")).toBe(false)
    expect(isEan13("590123412345")).toBe(false)
  })
  it("makes its own in the range that is free for shops", () => {
    for (let count = 0; count < 200; count++) {
      const code = ownBarcode()
      expect(code).toMatch(/^2\d{12}$/)
      expect(isEan13(code)).toBe(true)
    }
  })
  it("takes a number with and without its first 0 as the same", () => {
    expect(sameBarcodes("036000291452")).toEqual(["036000291452", "0036000291452"])
    expect(sameBarcodes("0036000291452")).toEqual(["0036000291452", "036000291452"])
    expect(sameBarcodes("5901234123457")).toEqual(["5901234123457"])
  })
  it("accepts what a scanner can read, or nothing", () => {
    for (const good of ["", "ABC-1", " 5901234123457 ", "a/b+c"])
      expect(barcodeSchema.safeParse(good).success).toBe(true)
    for (const bad of ["12", "has space", "தமிழ்", "x".repeat(31)])
      expect(barcodeSchema.safeParse(bad).success).toBe(false)
  })
})

describe("the bars", () => {
  it("of a 13 digit number are the ones of the standard", () => {
    expect(barsOf("5901234123457")).toBe(
      "10100010110100111011001100100110111101001110101010110011011011001000010101110010011101000100101"
    )
  })
  it("of any other text start, check and stop as Code 128 says", () => {
    // The check is 104 + 1×48 + 2×42 + 3×42 + 4×17 + 5×18 + 6×19 + 7×35, divided by 103.
    expect(code128Values("PJJ123C")).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55, 106])
    const bars = barsOf("PJJ123C")
    expect(bars.startsWith("11010010000")).toBe(true)
    expect(bars.endsWith("1100011101011")).toBe(true)
    expect(bars.length).toBe(11 * 9 + 13)
  })
  it("give each letter its own pattern of the right width", () => {
    const letters = Array.from({ length: 94 }, (_, index) =>
      String.fromCharCode(33 + index)
    )
    const patterns = letters.map((letter) => barsOf(`${letter}AAA`).slice(11, 22))
    expect(new Set(patterns).size).toBe(94)
    for (const pattern of patterns) {
      const parts = widths(pattern)
      expect(parts.length).toBe(6)
      // The three bars together are always an even number wide.
      expect((parts[0] + parts[2] + parts[4]) % 2).toBe(0)
    }
  })
})
