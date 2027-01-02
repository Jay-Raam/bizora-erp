import { z } from "zod"
import { shareOf, type Paise, type Thousandths } from "../money"
import { tradeDate } from "./document.schema"

/** Where freight was written down before: on a line of a bill, or as an expense. */
export const COST_SOURCES = ["bill", "expense"] as const
export type CostSource = (typeof COST_SOURCES)[number]

/** A heavy item should carry more by its quantity, and a dear one by its value. */
export const SPREADS = ["value", "quantity"] as const
export type Spread = (typeof SPREADS)[number]

export const extraCostSchema = z.object({
  source: z.enum(COST_SOURCES),
  /** The line of the bill, or the expense. */
  sourceId: z.uuid("Choose the transport."),
  amount: z.number("Enter an amount.").int().min(1, "Enter an amount."),
  by: z.enum(SPREADS),
  date: tradeDate,
})
export type ExtraCostValues = z.infer<typeof extraCostSchema>

/** Shares an amount out without losing a paisa. Without any weight, all carry the same. */
export function spreadOver(amount: Paise, weights: number[]): Paise[] {
  const known = weights.some((weight) => weight > 0) ? weights : weights.map(() => 1)
  const total = known.reduce((sum, weight) => sum + weight, 0)
  let before = 0
  return known.map((weight) => {
    const part = shareOf(amount, before + weight, total) - shareOf(amount, before, total)
    before += weight
    return part
  })
}

/** What it did to one item, so that exactly this can be taken back. */
export type ExtraCostPart = {
  itemId: string
  amount: Paise
  /** What went into the value of the stock, for so many pieces that were there. */
  toStock: Paise
  pieces: Thousandths
}
