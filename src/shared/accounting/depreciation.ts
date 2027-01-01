import {
  addDays,
  addMonths,
  daysBetween,
  startOfFinancialYear,
  type IsoDate,
} from "../dates"
import { percentOf, shareOf, type BasisPoints, type Paise } from "../money"

/** "straight": the same each day until the end of its life. "reducing": a part of what is left. */
export const METHODS = ["straight", "reducing"] as const
export type Method = (typeof METHODS)[number]
export const METHOD_LABELS: Record<Method, string> = {
  straight: "The same each year",
  reducing: "A percentage of what is left",
}

export type Depreciated = {
  cost: Paise
  /** What it is still worth at the end. It never goes below this. */
  residual: Paise
  usedFrom: IsoDate
  method: Method
  lifeMonths: number | null
  rate: BasisPoints | null
  /** What was written off before Bizora, and until when. */
  opening: Paise
  openingOn: IsoDate | null
}

/**
 * Everything written off from the first day until the end of this one, by days as the Companies
 * Act does. It depends on nothing else, so what to book is always this less what is booked.
 */
export function writtenOffBy(asset: Depreciated, date: IsoDate): Paise {
  const { cost, residual, opening, openingOn, usedFrom } = asset
  const most = cost - residual
  const from = openingOn ? addDays(openingOn, 1) : usedFrom
  if (date < from) return opening
  if (asset.method === "straight") {
    const end = addMonths(usedFrom, asset.lifeMonths ?? 1)
    const left = daysBetween(from, end)
    const used = daysBetween(from, date) + 1
    return used >= left ? most : opening + shareOf(most - opening, used, left)
  }
  let written = opening
  for (let start = from; start <= date && written < most;) {
    const year = startOfFinancialYear(start)
    const next = addMonths(year, 12)
    const stop = date < next ? date : addDays(next, -1)
    written += shareOf(
      percentOf(cost - written, asset.rate ?? 0),
      daysBetween(start, stop) + 1,
      daysBetween(year, next)
    )
    start = next
  }
  return Math.min(written, most)
}

/** What each financial year writes off, for the page of one asset. Its first year may be a part. */
export function yearsOf(
  asset: Depreciated,
  most = 15
): { from: IsoDate; to: IsoDate; amount: Paise; left: Paise }[] {
  const years = []
  const first = asset.openingOn ? addDays(asset.openingOn, 1) : asset.usedFrom
  let written = asset.opening
  for (
    let from = first;
    years.length < most && written < asset.cost - asset.residual;
    from = addMonths(startOfFinancialYear(from), 12)
  ) {
    const to = addDays(addMonths(startOfFinancialYear(from), 12), -1)
    const until = writtenOffBy(asset, to)
    years.push({ from, to, amount: until - written, left: asset.cost - until })
    written = until
  }
  return years
}
