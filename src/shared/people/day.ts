import type { HalfDays } from "./half-days"

/** One day of one person in half days. They always add up to 2. */
export type DayParts = {
  present: HalfDays
  paidLeave: HalfDays
  unpaidLeave: HalfDays
  holiday: HalfDays
  off: HalfDays
  absent: HalfDays
}

export const DAY_KINDS = {
  present: "Present",
  late: "Late",
  half: "Half day",
  leave: "On leave",
  absent: "Absent",
  holiday: "Holiday",
  off: "Day off",
  missing: "Check-out missing",
  /** Today, or a day that is still to come. */
  open: "Not over yet",
} as const
export type DayKind = keyof typeof DAY_KINDS

/** The one word for a day, for calendars and lists. */
export function dayKind(
  day: DayParts & { state: "over" | "missing" | "open"; lateMinutes: number }
): DayKind {
  if (day.state === "missing") return "missing"
  if (day.holiday > 0) return "holiday"
  if (day.off > 0) return "off"
  if (day.paidLeave + day.unpaidLeave === 2) return "leave"
  if (day.state === "open") return "open"
  if (day.absent === 2) return "absent"
  if (day.absent > 0 || day.paidLeave + day.unpaidLeave > 0) return "half"
  return day.lateMinutes > 0 ? "late" : "present"
}
