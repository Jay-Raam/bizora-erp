import "server-only"
import { and, eq, inArray, sql } from "drizzle-orm"
import { addDays, type IsoDate } from "@/shared/dates"
import { employeePostings, holidays, shiftAssignments, shifts } from "../../db/schema"
import type { Workspace } from "../access/workspace"
import { dayBegins, dayEnds, isOffDay, type ShiftTimes } from "./day.rules"

export type WorkCalendar = {
  shiftOf: (
    employeeId: string,
    date: IsoDate
  ) => ShiftTimes & { id: string; name: string }
  branchOf: (employeeId: string, date: IsoDate) => string
  /** The name of the holiday, or null. */
  holidayOf: (employeeId: string, date: IsoDate) => string | null
  /** True when nobody expects the person to come. */
  isFree: (employeeId: string, date: IsoDate) => boolean
  /** From when until when check-ins belong to this day. */
  windowOf: (employeeId: string, date: IsoDate) => { begins: Date; ends: Date }
}

type Dated = { employeeId: string; startsOn: IsoDate }

/** The entry that counts on a day: the latest that has started, or else the first one. */
function pick<Entry extends Dated>(entries: Entry[] | undefined, date: IsoDate) {
  return entries?.findLast((entry) => entry.startsOn <= date)
}

function byEmployee<Entry extends Dated>(entries: Entry[]): Map<string, Entry[]> {
  const groups = new Map<string, Entry[]>()
  for (const entry of entries)
    groups.set(entry.employeeId, [...(groups.get(entry.employeeId) ?? []), entry])
  return groups
}

/** Shifts, branches and holidays of these people. A holiday can belong to one branch only. */
export async function loadCalendar(
  { tx, access }: Workspace,
  employeeIds: string[],
  from: IsoDate,
  to: IsoDate
): Promise<WorkCalendar> {
  const orgId = access.organisation.id
  const allShifts = await tx.select().from(shifts).where(eq(shifts.orgId, orgId))
  const usual = allShifts.find((shift) => shift.isDefault)
  if (!usual) throw new Error("The organisation has no usual shift")
  const shiftById = new Map(allShifts.map((shift) => [shift.id, shift]))
  const assignments = byEmployee(
    await tx
      .select()
      .from(shiftAssignments)
      .where(
        and(
          eq(shiftAssignments.orgId, orgId),
          inArray(shiftAssignments.employeeId, employeeIds)
        )
      )
      .orderBy(shiftAssignments.startsOn)
  )
  const postings = byEmployee(
    await tx
      .select()
      .from(employeePostings)
      .where(
        and(
          eq(employeePostings.orgId, orgId),
          inArray(employeePostings.employeeId, employeeIds)
        )
      )
      .orderBy(employeePostings.startsOn)
  )
  const free = new Map(
    (
      await tx
        .select()
        .from(holidays)
        .where(
          and(eq(holidays.orgId, orgId), sql`${holidays.date} between ${from} and ${to}`)
        )
    ).map((holiday) => [`${holiday.date} ${holiday.branchId ?? "all"}`, holiday.name])
  )

  const shiftOf: WorkCalendar["shiftOf"] = (employeeId, date) =>
    shiftById.get(pick(assignments.get(employeeId), date)?.shiftId ?? "") ?? usual
  const branchOf: WorkCalendar["branchOf"] = (employeeId, date) => {
    const own = postings.get(employeeId)
    return (pick(own, date) ?? own![0]).branchId
  }
  const holidayOf: WorkCalendar["holidayOf"] = (employeeId, date) =>
    free.get(`${date} all`) ?? free.get(`${date} ${branchOf(employeeId, date)}`) ?? null
  return {
    shiftOf,
    branchOf,
    holidayOf,
    isFree: (employeeId, date) =>
      holidayOf(employeeId, date) !== null || isOffDay(date, shiftOf(employeeId, date)),
    windowOf: (employeeId, date) => ({
      begins: dayBegins(date, shiftOf(employeeId, date)),
      ends: dayEnds(date, shiftOf(employeeId, addDays(date, 1))),
    }),
  }
}
