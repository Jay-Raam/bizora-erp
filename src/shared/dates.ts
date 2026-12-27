/** A calendar date with no time or time zone: "2026-12-23". */
export type IsoDate = string

const DAY = 86_400_000
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]

export function addDays(date: IsoDate, days: number): IsoDate {
  return new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10)
}

/** Whole days from `from` to `to`. Negative when `to` is earlier. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY)
}

/** The Monday of the week that holds this date. */
export function startOfWeek(date: IsoDate): IsoDate {
  const weekday = (new Date(date).getUTCDay() + 6) % 7
  return addDays(date, -weekday)
}

/**
 * Reads the ways a day is written in Indian files: "23/12/2026", "23-12-26", "23 Dec 2026" and
 * "2026-12-23". Returns null when it is not a real day.
 */
export function readDay(text: string): IsoDate | null {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text)
  const indian = /^(\d{1,2})[/. -](\d{1,2}|[a-z]{3,9})[/., -]+(\d{4}|\d{2})$/i.exec(text)
  const parts = iso ? iso.slice(1) : indian?.slice(1).reverse()
  if (!parts) return null
  const month = /^\d/.test(parts[1])
    ? parts[1]
    : String(
        MONTHS.findIndex(
          (name) => name.toLowerCase() === parts[1].slice(0, 3).toLowerCase()
        ) + 1
      )
  const year = parts[0].length === 2 ? `20${parts[0]}` : parts[0]
  const date = [year, month.padStart(2, "0"), parts[2].padStart(2, "0")].join("-")
  const real = new Date(`${date}T00:00:00Z`)
  return Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== date
    ? null
    : date
}

export function formatDate(date: IsoDate): string {
  const [year, month, day] = date.split("-").map(Number)
  return `${day} ${MONTHS[month - 1]} ${year}`
}

export function formatDayMonth(date: IsoDate): string {
  const [, month, day] = date.split("-").map(Number)
  return `${day} ${MONTHS[month - 1]}`
}

/** The Indian financial year runs from April to March. */
export function startOfFinancialYear(date: IsoDate): IsoDate {
  const [year, month] = date.split("-").map(Number)
  return `${month >= 4 ? year : year - 1}-04-01`
}

/** "26-27" for any day from April 2026 to March 2027. */
export function financialYear(date: IsoDate): string {
  const start = Number(startOfFinancialYear(date).slice(0, 4))
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`
}

/** Today's date in India, wherever the server or the person is. */
export function todayInIndia(now = Date.now()): IsoDate {
  return new Date(now + 5.5 * 60 * 60_000).toISOString().slice(0, 10)
}

const lastDayOfMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 0)).getUTCDate()

/** The same day some months later or earlier. 31 January plus one month is 28 February. */
export function addMonths(date: IsoDate, months: number): IsoDate {
  const [year, month, day] = date.split("-").map(Number)
  const count = year * 12 + month - 1 + months
  const [newYear, newMonth] = [Math.floor(count / 12), (count % 12) + 1]
  const newDay = Math.min(day, lastDayOfMonth(newYear, newMonth))
  return [newYear, newMonth, newDay]
    .map((part) => String(part).padStart(2, "0"))
    .join("-")
}

export const startOfMonth = (date: IsoDate): IsoDate => `${date.slice(0, 7)}-01`
export const endOfMonth = (date: IsoDate): IsoDate =>
  addDays(addMonths(startOfMonth(date), 1), -1)

export type Period = { from: IsoDate; to: IsoDate }

/**
 * The period just before this one. Whole months are compared with as many whole months, and
 * anything else with as many days.
 */
export function periodBefore({ from, to }: Period): Period {
  if (from === startOfMonth(from) && to === endOfMonth(to)) {
    const months = monthsBetween(from, to) + 1
    return { from: addMonths(from, -months), to: addDays(from, -1) }
  }
  const days = daysBetween(from, to) + 1
  return { from: addDays(from, -days), to: addDays(from, -1) }
}

/** The same period one year earlier. The end of February stays the end of February. */
export function yearBefore({ from, to }: Period): Period {
  const end = addMonths(to, -12)
  return { from: addMonths(from, -12), to: to === endOfMonth(to) ? endOfMonth(end) : end }
}

function monthsBetween(from: IsoDate, to: IsoDate): number {
  const count = (date: IsoDate) =>
    Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7))
  return count(to) - count(from)
}

/** "2026-12" becomes "December 2026". */
export function formatMonth(month: string): string {
  const [year, number] = month.split("-").map(Number)
  const name = new Date(Date.UTC(year, number - 1, 1)).toLocaleString("en-IN", {
    month: "long",
    timeZone: "UTC",
  })
  return `${name} ${year}`
}
