import { expect, it } from "vitest"
import { spreadOver } from "@/shared/trade/extra-cost"

it("shares an amount out without losing a paisa", () => {
  expect(spreadOver(50_000, [300_000, 100_000])).toEqual([37_500, 12_500])
  const thirds = spreadOver(10_000, [1, 1, 1])
  expect(thirds).toEqual([3_333, 3_334, 3_333])
  expect(thirds.reduce((total, part) => total + part, 0)).toBe(10_000)
  // Goods that came for nothing carry the same each.
  expect(spreadOver(100, [0, 0])).toEqual([50, 50])
  expect(spreadOver(100, [0, 7])).toEqual([0, 100])
})
