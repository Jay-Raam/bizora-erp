import type { Paise } from "@/shared/money"

/** Pay and contributions are whole rupees. */
export const toRupee = (amount: Paise): Paise => Math.round(amount / 100) * 100

/** ESI rounds every share up to the next rupee. */
export const toRupeeUp = (amount: Paise): Paise => Math.ceil(amount / 100) * 100

/** Splits an amount by parts, so that nothing is lost: the largest remainders get the last rest. */
export function splitAmount(amount: Paise, parts: number[]): Paise[] {
  const whole = parts.reduce((sum, part) => sum + part, 0)
  if (whole === 0) return parts.map(() => 0)
  const exact = parts.map((part) => (amount * part) / whole)
  const shares = exact.map(Math.floor)
  const order = exact
    .map((share, index) => ({ index, rest: share - Math.floor(share) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index)
  let left = amount - shares.reduce((sum, share) => sum + share, 0)
  for (const { index } of order) {
    if (left <= 0) break
    shares[index]++
    left--
  }
  return shares
}
