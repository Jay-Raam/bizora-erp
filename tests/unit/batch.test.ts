import { describe, expect, it } from "vitest"
import { chooseBatches, describeBatch, isExpired, nextParts } from "@/shared/trade/batch"

const batch = (id: string, quantity: number, expiresOn: string | null = null) => ({
  id,
  number: id,
  expiresOn,
  quantity,
})
const short = (parts: { id: string; quantity: number }[]) =>
  parts.map(({ id, quantity }) => `${id} ${quantity}`)

describe("goods that leave", () => {
  const shelf = [
    batch("never", 50),
    batch("late", 10, "2027-06-30"),
    batch("soon", 5, "2027-01-31"),
    batch("bad", 7, "2026-12-31"),
    batch("empty", 0, "2027-01-02"),
  ]
  it("take what expires first, and never what has expired", () => {
    const { parts, short: missing } = chooseBatches(shelf, 0, 20, "2027-01-01")
    expect(short(parts)).toEqual(["soon 5", "late 10", "never 5"])
    expect(missing).toBe(0)
  })
  it("take what has no batch before that", () => {
    expect(short(chooseBatches(shelf, 8, 10, "2027-01-01").parts)).toEqual(["soon 2"])
    expect(chooseBatches(shelf, 8, 8, "2027-01-01")).toEqual({ parts: [], short: 0 })
  })
  it("say how much is missing when the rest has expired", () => {
    expect(chooseBatches(shelf, 0, 70, "2027-01-01").short).toBe(5)
    // For a correction or a transfer, expired goods count too.
    expect(chooseBatches(shelf, 0, 70, null).short).toBe(0)
  })
  it("can still be sold on the last day", () => {
    expect(isExpired("2027-01-31", "2027-01-31")).toBe(false)
    expect(isExpired("2027-01-31", "2027-02-01")).toBe(true)
    expect(isExpired(null, "2099-01-01")).toBe(false)
  })
})

describe("goods that come back", () => {
  const moved = [batch("a", 5), batch("b", 10)]
  it("go to the batches they came from, one return after the other", () => {
    expect(short(nextParts(moved, [], 7))).toEqual(["a 5", "b 2"])
    expect(short(nextParts(moved, [batch("a", 5), batch("b", 2)], 8))).toEqual(["b 8"])
    expect(short(nextParts(moved, [batch("a", 3)], 4))).toEqual(["a 2", "b 2"])
  })
  it("leave the rest without a batch when it had none", () => {
    expect(short(nextParts([batch("a", 1)], [], 4))).toEqual(["a 1"])
    expect(nextParts([], [], 4)).toEqual([])
  })
})

it("is written with its day", () => {
  expect(describeBatch(batch("B-12", 1, "2027-03-31"))).toBe("B-12, expires 31 Mar 2027")
  expect(describeBatch(batch("DYE 4", 1))).toBe("DYE 4")
})
