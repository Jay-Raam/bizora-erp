import { expect, it } from "vitest"
import { leftOnLines } from "@/shared/trade/order-parts"

const goods = (itemId: string | null, quantity: number, description = "") => ({
  itemId,
  description,
  quantity,
})

it("takes what went on off the order, from its first line down", () => {
  const order = [goods("a", 100), goods("b", 5), goods("a", 20)]
  expect(leftOnLines(order, [])).toEqual([100, 5, 20])
  expect(leftOnLines(order, [goods("a", 60), goods("a", 50), goods("b", 5)])).toEqual([
    0, 0, 10,
  ])
  // More than was ordered, and goods that were not, leave nothing below zero.
  expect(leftOnLines(order, [goods("a", 500), goods("c", 7)])).toEqual([0, 5, 0])
})

it("knows something without an item by its words", () => {
  const order = [goods(null, 2, "Delivery"), goods(null, 1, "Packing")]
  expect(leftOnLines(order, [goods(null, 1, " delivery ")])).toEqual([1, 1])
})
