import { daysBetween, type IsoDate } from "../dates"
import type { Paise } from "../money"

/**
 * Gratuity, statutory bonus and pay for unused leave. These are estimates for HR to check: the
 * law has exceptions that the app does not know.
 */

/** Gratuity is paid up to this, under the Payment of Gratuity rules. */
export const GRATUITY_LIMIT: Paise = 20_00_000_00
/** Bonus is owed to those whose wages are at most this much a month. */
export const BONUS_ELIGIBLE_UP_TO: Paise = 21_000_00
/** Wages above this count as this much, unless the minimum wage is higher. */
export const BONUS_WAGE_LIMIT: Paise = 7_000_00
export const BONUS_RATES = { least: 833, most: 2000 } as const

const toRupee = (amount: number): Paise => Math.round(amount / 100) * 100

/** Wages are basic pay and allowances that count, and never less than half of the whole pay. */
export const wagesOf = (counted: Paise, total: Paise): Paise =>
  Math.max(counted, Math.round(total / 2))

/** Full years and months from the first day to the last day, both of them worked. */
export function serviceOf(joinedOn: IsoDate, lastDay: IsoDate) {
  const [fromYear, fromMonth, fromDay] = joinedOn.split("-").map(Number)
  const end = new Date(Date.parse(lastDay) + 86_400_000)
  let months = (end.getUTCFullYear() - fromYear) * 12 + end.getUTCMonth() + 1 - fromMonth
  if (end.getUTCDate() < fromDay) months -= 1
  months = Math.max(0, months)
  return { years: Math.floor(months / 12), months: months % 12 }
}

export function gratuityOf(
  wages: Paise,
  joinedOn: IsoDate,
  lastDay: IsoDate,
  /** One year is enough for a fixed term, and none is needed after death or disablement. */
  needsYears: number
) {
  const { years, months } = serviceOf(joinedOn, lastDay)
  // More than half a year counts as a whole one.
  const counted = years + (months >= 6 ? 1 : 0)
  const eligible = years >= needsYears
  const amount = eligible
    ? Math.min(toRupee((wages * 15 * counted) / 26), GRATUITY_LIMIT)
    : 0
  return { years, months, counted, eligible, amount }
}

/** `days` may end in a half. One day is a 26th of a month's wages. */
export const leavePayOf = (wages: Paise, days: number): Paise =>
  toRupee((wages * days) / 26)

/** The months of a financial year in which somebody worked, and whether they worked 30 days. */
export function bonusMonths(
  year: number,
  joinedOn: IsoDate,
  lastDay: IsoDate | null,
  today: IsoDate
) {
  const later = (a: IsoDate, b: IsoDate) => (a > b ? a : b)
  const earlier = (a: IsoDate, b: IsoDate) => (a < b ? a : b)
  const from = later(joinedOn, `${year}-04-01`)
  const to = earlier(earlier(lastDay ?? today, `${year + 1}-03-31`), today)
  if (to < from || daysBetween(from, to) + 1 < 30) return 0
  const index = (date: IsoDate) =>
    Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7))
  return index(to) - index(from) + 1
}

export const bonusOf = (
  wages: Paise,
  months: number,
  rate: number,
  limit: Paise
): Paise => toRupee((Math.min(wages, limit) * months * rate) / 10_000)
