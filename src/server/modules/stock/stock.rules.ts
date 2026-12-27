import { shareOf, type Paise, type Thousandths } from "@/shared/money"

export type StockLevel = { quantity: Thousandths; value: Paise }

/** Goods coming in raise the average cost of everything that is there. */
export function addStock(
  level: StockLevel,
  quantity: Thousandths,
  value: Paise
): StockLevel {
  return { quantity: level.quantity + quantity, value: level.value + value }
}

/**
 * Goods going out leave at the average cost. The last piece takes everything that is left, so
 * no paise stay behind on an empty shelf. Null when there are not enough.
 */
export function takeStock(
  level: StockLevel,
  quantity: Thousandths
): { level: StockLevel; cost: Paise } | null {
  if (quantity > level.quantity) return null
  const cost =
    quantity === level.quantity
      ? level.value
      : shareOf(level.value, quantity, level.quantity)
  return {
    level: { quantity: level.quantity - quantity, value: level.value - cost },
    cost,
  }
}

/**
 * Takes back goods at exactly what they cost when they came in, for a cancelled or returned
 * purchase. Null when they are no longer there, or when that value is no longer there.
 */
export function takeStockAtCost(
  level: StockLevel,
  quantity: Thousandths,
  cost: Paise
): StockLevel | null {
  const left = { quantity: level.quantity - quantity, value: level.value - cost }
  if (left.quantity < 0 || left.value < 0) return null
  return left.quantity === 0 && left.value !== 0 ? null : left
}
