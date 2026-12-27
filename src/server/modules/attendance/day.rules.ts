import { addDays, type IsoDate } from "@/shared/dates"
import { minutesBetween, momentOf, type Minutes } from "@/shared/people/clock"
import type { DayParts } from "@/shared/people/day"
import type { HalfDays } from "@/shared/people/half-days"

/** Works out one day of one person. No database, so every case can be tested by itself. */

export type ShiftTimes = {
  startsAt: Minutes
  endsAt: Minutes
  breakMinutes: Minutes
  graceMinutes: Minutes
  fullDayMinutes: Minutes
  halfDayMinutes: Minutes
  /** 0 is Sunday. */
  offDays: number[]
}

export type DayFacts = {
  date: IsoDate
  shift: ShiftTimes
  isHoliday: boolean
  paidLeave: HalfDays
  unpaidLeave: HalfDays
  /** Check-ins that belong to this day, in order. */
  punches: Date[]
  /** Times that replace the check-ins. Both empty when the person was not there. */
  correction: { cameAt: Date | null; leftAt: Date | null } | null
  /** True once no check-in can belong to this day any more. */
  isOver: boolean
}

export type DayResult = DayParts & {
  cameAt: Date | null
  leftAt: Date | null
  workedMinutes: Minutes
  lateMinutes: Minutes
  overtimeMinutes: Minutes
  state: "over" | "missing" | "open"
}

const DAY: Minutes = 1440
/** People come at most this long before their shift. Earlier check-ins belong to the day before. */
const EARLY: Minutes = 4 * 60
/** Only longer work has a break in it. */
const BREAK_AFTER: Minutes = 5 * 60
/** A few minutes at the end of the day are not overtime. */
const LEAST_OVERTIME: Minutes = 30

export const weekday = (date: IsoDate) => new Date(date).getUTCDay()
export const isOffDay = (date: IsoDate, shift: ShiftTimes) =>
  shift.offDays.includes(weekday(date))

/** From when check-ins belong to this day. It ends where the next day begins. */
export const dayBegins = (date: IsoDate, shift: ShiftTimes): Date =>
  momentOf(date, shift.startsAt - EARLY)

export const dayEnds = (date: IsoDate, nextShift: ShiftTimes): Date =>
  dayBegins(addDays(date, 1), nextShift)

/** A night shift ends on the next day. */
export const shiftLength = ({ startsAt, endsAt }: ShiftTimes): Minutes =>
  endsAt > startsAt ? endsAt - startsAt : endsAt + DAY - startsAt

export function workOutDay(facts: DayFacts): DayResult {
  const { date, shift, correction, punches, isOver } = facts
  const cameAt = correction ? correction.cameAt : (punches[0] ?? null)
  const leftAt = correction
    ? correction.leftAt
    : punches.length > 1
      ? punches[punches.length - 1]
      : null
  const workedMinutes = timeWorked(cameAt, leftAt, shift)
  const leave = Math.min(2, facts.paidLeave + facts.unpaidLeave)
  const paidLeave = Math.min(2, facts.paidLeave)
  const rest = 2 - leave

  const result: DayResult = {
    present: 0,
    paidLeave,
    unpaidLeave: leave - paidLeave,
    holiday: 0,
    off: 0,
    absent: 0,
    cameAt,
    leftAt,
    workedMinutes,
    lateMinutes: 0,
    overtimeMinutes: 0,
    state: isOver ? "over" : "open",
  }
  // Nobody has to come on these days, so all work is extra.
  if (facts.isHoliday || isOffDay(date, shift)) {
    result[facts.isHoliday ? "holiday" : "off"] = rest
    result.overtimeMinutes = workedMinutes
    if (isOver && cameAt && !leftAt) result.state = "missing"
    return result
  }

  const earned =
    workedMinutes >= shift.fullDayMinutes
      ? 2
      : workedMinutes >= shift.halfDayMinutes
        ? 1
        : 0
  result.present = Math.min(rest, earned)
  result.absent = rest - result.present
  if (cameAt && leave === 0) {
    const after = minutesBetween(momentOf(date, shift.startsAt), cameAt)
    if (after > shift.graceMinutes) result.lateMinutes = after
  }
  const extra = workedMinutes - (shiftLength(shift) - shift.breakMinutes)
  if (extra >= LEAST_OVERTIME) result.overtimeMinutes = extra
  // Someone came but never left. Nobody can say how long they worked until it is corrected.
  if (isOver && cameAt && !leftAt && rest > 0) result.state = "missing"
  return result
}

function timeWorked(
  cameAt: Date | null,
  leftAt: Date | null,
  shift: ShiftTimes
): Minutes {
  if (!cameAt || !leftAt) return 0
  const there = minutesBetween(cameAt, leftAt)
  return Math.max(0, there > BREAK_AFTER ? there - shift.breakMinutes : there)
}
