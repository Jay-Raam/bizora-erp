import type { IsoDate } from "@/shared/dates"
import type { HalfDays } from "@/shared/people/half-days"

/** How much leave people get. No database. */

export type LeavePolicy = {
  paid: boolean
  perYear: HalfDays
  given: "yearly" | "monthly"
}
export type Grant = { period: string; halfDays: HalfDays }

const monthNumber = (date: IsoDate) => Number(date.slice(5, 7))
const yearOf = (date: IsoDate) => Number(date.slice(0, 4))

/**
 * Everything this person should have been given this year until today. Who joins in the first half
 * of a month gets that month, and who joins during the year gets a share for the months left.
 */
export function grantsDue(
  policy: LeavePolicy,
  employee: { joinedOn: IsoDate; lastDay: IsoDate | null },
  today: IsoDate
): Grant[] {
  const year = yearOf(today)
  if (!policy.paid || policy.perYear === 0 || employee.joinedOn > today) return []
  if (employee.lastDay && employee.lastDay < today) return []
  const joinedNow = yearOf(employee.joinedOn) === year
  const first = joinedNow
    ? monthNumber(employee.joinedOn) + (Number(employee.joinedOn.slice(8)) > 15 ? 1 : 0)
    : 1
  // Rounded on the running total, so that twelve months give exactly one year.
  const upTo = (month: number) => Math.round((policy.perYear * month) / 12)

  if (policy.given === "yearly") {
    const halfDays = upTo(12) - upTo(first - 1)
    return halfDays > 0 ? [{ period: String(year), halfDays }] : []
  }
  const grants: Grant[] = []
  for (let month = first; month <= monthNumber(today); month++) {
    const halfDays = upTo(month) - upTo(month - 1)
    if (halfDays > 0)
      grants.push({ period: `${year}-${String(month).padStart(2, "0")}`, halfDays })
  }
  return grants
}

/** What goes along into the next year. Leave that was overdrawn does not. */
export const carriedOver = (left: HalfDays, most: HalfDays): HalfDays =>
  Math.min(Math.max(left, 0), most)
