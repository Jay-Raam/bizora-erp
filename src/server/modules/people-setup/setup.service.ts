import "server-only"
import { and, eq, isNull, sql } from "drizzle-orm"
import { formatDate, todayInIndia, type IsoDate } from "@/shared/dates"
import { formatClock, formatLength } from "@/shared/people/clock"
import { formatDays } from "@/shared/people/half-days"
import type {
  HolidayValues,
  LeaveTypeValues,
  ShiftValues,
} from "@/shared/people/people.schema"
import {
  departments,
  holidays,
  leaveTypes,
  shiftAssignments,
  shifts,
} from "../../db/schema"
import { AppError, isUniqueViolation, notAllowed, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import { refuseClosedMonth } from "../attendance/month-lock"
import { lockEmployee } from "../employees/employees.service"
import { findChanges, recordHistory } from "../history/record"
import { giveLeaveDue, listLeaveTypes } from "../leave/balances.service"
import { findBranch } from "../organisation/organisation.service"

const orgOf = (workspace: Workspace) => workspace.access.organisation.id
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

function record(
  workspace: Workspace,
  action: string,
  id: string,
  label: string,
  changes: ReturnType<typeof findChanges> = []
) {
  return recordHistory(workspace, {
    action,
    entityType: "peopleSetup",
    entityId: id,
    label,
    changes,
  })
}

async function withFreeName<Result>(work: () => Promise<Result>): Promise<Result> {
  try {
    return await work()
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError("CONFLICT", "There is already one with this name or day.", "name")
  }
}

export async function getSetup(workspace: Workspace) {
  const { tx } = workspace
  const orgId = orgOf(workspace)
  const yearStart = `${todayInIndia().slice(0, 4)}-01-01`
  return {
    departments: await tx
      .select()
      .from(departments)
      .where(and(eq(departments.orgId, orgId), isNull(departments.closedAt)))
      .orderBy(departments.name),
    shifts: await tx
      .select()
      .from(shifts)
      .where(and(eq(shifts.orgId, orgId), isNull(shifts.closedAt)))
      .orderBy(sql`${shifts.isDefault} desc`, shifts.name),
    holidays: await tx
      .select()
      .from(holidays)
      .where(and(eq(holidays.orgId, orgId), sql`${holidays.date} >= ${yearStart}`))
      .orderBy(holidays.date),
    leaveTypes: await listLeaveTypes(workspace),
  }
}

// ---------- Departments ----------

export async function saveDepartment(
  workspace: Workspace,
  id: string | null,
  name: string
): Promise<string> {
  const { tx } = workspace
  const [saved] = await withFreeName(async () =>
    id
      ? tx
          .update(departments)
          .set({ name })
          .where(and(eq(departments.orgId, orgOf(workspace)), eq(departments.id, id)))
          .returning()
      : tx
          .insert(departments)
          .values({ orgId: orgOf(workspace), name })
          .returning()
  )
  if (!saved) throw notFound("The department")
  await record(workspace, id ? "department.changed" : "department.added", saved.id, name)
  return saved.id
}

// ---------- Shifts ----------

const SHIFT_LABELS = {
  name: "Name",
  hours: "Hours",
  break: "Break",
  grace: "Late after",
  full: "Full day",
  half: "Half day",
  off: "Days off",
}
const describeShift = (shift: ShiftValues) => ({
  name: shift.name,
  hours: `${formatClock(shift.startsAt)} to ${formatClock(shift.endsAt)}`,
  break: formatLength(shift.breakMinutes),
  grace: formatLength(shift.graceMinutes),
  full: formatLength(shift.fullDayMinutes),
  half: formatLength(shift.halfDayMinutes),
  off: shift.offDays.map((day) => WEEKDAYS[day]).join(", ") || "None",
})

/** Changes count for all months that are not closed yet. */
export async function saveShift(
  workspace: Workspace,
  id: string | null,
  values: ShiftValues
): Promise<string> {
  const { tx } = workspace
  const [before] = id
    ? await tx
        .select()
        .from(shifts)
        .where(and(eq(shifts.orgId, orgOf(workspace)), eq(shifts.id, id)))
        .for("update")
    : []
  if (id && !before) throw notFound("The shift")
  const [after] = await withFreeName(async () =>
    before
      ? tx.update(shifts).set(values).where(eq(shifts.id, before.id)).returning()
      : tx
          .insert(shifts)
          .values({ ...values, orgId: orgOf(workspace) })
          .returning()
  )
  const changes = findChanges(
    SHIFT_LABELS,
    before ? describeShift(before) : {},
    describeShift(after)
  )
  if (changes.length > 0)
    await record(
      workspace,
      before ? "shift.changed" : "shift.added",
      after.id,
      after.name,
      changes
    )
  return after.id
}

/** Gives someone another shift from a day on. The day may be ahead, to plan the next weeks. */
export async function assignShift(
  workspace: Workspace,
  employeeId: string,
  shiftId: string,
  startsOn: IsoDate
) {
  const { tx, access } = workspace
  const employee = await lockEmployee(workspace, employeeId)
  if (!access.can("attendance.edit", employee.branchId)) throw notAllowed()
  await refuseClosedMonth(workspace, startsOn, "startsOn")
  if (startsOn < employee.joinedOn)
    throw new AppError("INVALID", "This is before their first day.", "startsOn")
  const [shift] = await tx
    .select()
    .from(shifts)
    .where(
      and(
        eq(shifts.orgId, orgOf(workspace)),
        eq(shifts.id, shiftId),
        isNull(shifts.closedAt)
      )
    )
  if (!shift) throw notFound("The shift")
  await tx
    .insert(shiftAssignments)
    .values({ orgId: orgOf(workspace), employeeId, shiftId, startsOn })
    .onConflictDoUpdate({
      target: [shiftAssignments.employeeId, shiftAssignments.startsOn],
      set: { shiftId },
    })
  await recordHistory(workspace, {
    action: "employee.shift",
    entityType: "employee",
    entityId: employee.id,
    label: `${employee.name} (${employee.code})`,
    branchId: employee.branchId,
    changes: [
      { field: "Shift", before: null, after: shift.name },
      { field: "From", before: null, after: formatDate(startsOn) },
    ],
  })
}

// ---------- Holidays ----------

export async function addHoliday(workspace: Workspace, values: HolidayValues) {
  await refuseClosedMonth(workspace, values.date, "date")
  if (values.branchId) await findBranch(workspace, values.branchId)
  const [holiday] = await withFreeName(async () =>
    workspace.tx
      .insert(holidays)
      .values({ ...values, orgId: orgOf(workspace) })
      .returning()
  )
  await record(workspace, "holiday.added", holiday.id, holiday.name, [
    { field: "Day", before: null, after: formatDate(holiday.date) },
  ])
}

export async function removeHoliday(workspace: Workspace, id: string) {
  const { tx } = workspace
  const [holiday] = await tx
    .select()
    .from(holidays)
    .where(and(eq(holidays.orgId, orgOf(workspace)), eq(holidays.id, id)))
  if (!holiday) throw notFound("The holiday")
  await refuseClosedMonth(workspace, holiday.date, "date")
  await tx.delete(holidays).where(eq(holidays.id, id))
  await record(workspace, "holiday.removed", id, holiday.name, [
    { field: "Day", before: formatDate(holiday.date), after: null },
  ])
}

// ---------- Kinds of leave ----------

const LEAVE_LABELS = {
  name: "Name",
  paid: "Paid",
  perYear: "Days a year",
  given: "Given",
  carryMax: "Goes along into the next year",
}
const describeLeaveType = (type: LeaveTypeValues) => ({
  name: type.name,
  paid: type.paid ? "Yes" : "No",
  perYear: formatDays(type.perYear),
  given: type.given === "yearly" ? "In January" : "Every month",
  carryMax: formatDays(type.carryMax),
})

/** What was given already stays. The new numbers count from the next time leave is given. */
export async function saveLeaveType(
  workspace: Workspace,
  id: string | null,
  values: LeaveTypeValues
): Promise<string> {
  const { tx } = workspace
  const before = id
    ? (await listLeaveTypes(workspace)).find((type) => type.id === id)
    : undefined
  if (id && !before) throw notFound("The kind of leave")
  if (before && before.paid !== values.paid)
    throw new AppError(
      "CONFLICT",
      "Paid leave stays paid. Add a new kind instead.",
      "paid"
    )
  const { paid, ...changeable } = values
  const [after] = await withFreeName(async () =>
    before
      ? tx
          .update(leaveTypes)
          .set(changeable)
          .where(eq(leaveTypes.id, before.id))
          .returning()
      : tx
          .insert(leaveTypes)
          .values({ ...changeable, paid, orgId: orgOf(workspace) })
          .returning()
  )
  await giveLeaveDue(workspace)
  const changes = findChanges(
    LEAVE_LABELS,
    before ? describeLeaveType(before) : {},
    describeLeaveType(after)
  )
  if (changes.length > 0)
    await record(
      workspace,
      before ? "leaveType.changed" : "leaveType.added",
      after.id,
      after.name,
      changes
    )
  return after.id
}

/** No longer offered. People keep what they have taken. */
export async function closeLeaveType(workspace: Workspace, id: string) {
  const [closed] = await workspace.tx
    .update(leaveTypes)
    .set({ closedAt: new Date() })
    .where(
      and(
        eq(leaveTypes.orgId, orgOf(workspace)),
        eq(leaveTypes.id, id),
        isNull(leaveTypes.closedAt)
      )
    )
    .returning()
  if (!closed) throw notFound("The kind of leave")
  await record(workspace, "leaveType.closed", id, closed.name)
}
