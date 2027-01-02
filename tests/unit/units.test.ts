import { describe, expect, it } from "vitest"
import {
  inPacks,
  piecesOf,
  piecesText,
  rateOfPack,
  rateOfPiece,
} from "@/shared/trade/units"
import { itemFormSchema } from "@/shared/trade/item.schema"

describe("a bigger unit", () => {
  it("is turned into pieces, and into text", () => {
    const line = { quantity: 10_000, perUnit: 12_000, baseUnit: "pcs" }
    expect(piecesOf(line)).toBe(120_000)
    expect(piecesText(line)).toBe("120 pcs")
    expect(piecesText({ ...line, perUnit: 1_000 })).toBe("")
    // Half a box, and a roll of 25.5 metres.
    expect(piecesOf({ quantity: 500, perUnit: 12_000 })).toBe(6_000)
    expect(piecesOf({ quantity: 3_000, perUnit: 25_500 })).toBe(76_500)
  })
  it("costs as much as its pieces", () => {
    expect(rateOfPack(8_350, 12_000)).toBe(100_200)
    expect(rateOfPiece(100_200, 12_000)).toBe(8_350)
    expect(rateOfPiece(100_000, 12_000)).toBe(8_333)
  })
  it("is shown for what is on the shelf", () => {
    const item = { unit: "pcs", packUnit: "box", packSize: 12_000 }
    expect(inPacks(120_000, item)).toBe("10 box")
    expect(inPacks(112_500, item)).toBe("9 box and 4.5 pcs")
    expect(inPacks(11_000, item)).toBe("")
    expect(inPacks(120_000, { ...item, packUnit: "", packSize: null })).toBe("")
  })
})

it("needs a size and another unit on the form of the item", () => {
  const typed = {
    code: "A",
    name: "Apple",
    kind: "goods" as const,
    unit: "pcs" as const,
    packUnit: "box" as const,
    packSize: "12",
    hsn: "0808",
    saleRate: "",
    purchaseRate: "",
    tracksStock: true,
    reorderLevel: "",
    gstRate: "500",
    gstFrom: "2017-07-01",
  }
  const problems = (more: object) =>
    itemFormSchema
      .safeParse({ ...typed, ...more })
      .error?.issues.map(({ path }) => path[0])
  expect(itemFormSchema.parse(typed)).toMatchObject({ packUnit: "box", packSize: 12_000 })
  expect(itemFormSchema.parse({ ...typed, packUnit: "", packSize: "" })).toMatchObject({
    packUnit: "",
    packSize: null,
  })
  expect(problems({ packSize: "" })).toEqual(["packSize"])
  expect(problems({ packUnit: "pcs" })).toEqual(["packUnit"])
})
