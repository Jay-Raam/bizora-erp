import "server-only"
import { and, eq, inArray, sql } from "drizzle-orm"
import {
  addDays,
  endOfMonth,
  formatDate,
  formatMonth,
  todayInIndia,
  type IsoDate,
} from "@/shared/dates"
import { formatClock, momentOf, clockOf } from "@/shared/people/clock"
import { dayKind, type DayKind } from "@/shared/people/day"
import type { CorrectionValues, PunchRow } from "@/shared/people/people.schema"
import {
  attendanceCorrections,
  attendanceDays,
  attendanceMonths,
  employees,
  punches,
} from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import { whereAllowed, type Workspace } from "../access/workspace"
import {
  askManager,
  requestApproval,
  withdrawRequest,
} from "../approvals/approvals.service"
import { registerApprovalSubject } from "../approvals/subjects"
import {
  lockEmployee,
  recordPath,
  workedIn,
  type Employee,
} from "../employees/employees.service"
import { recordHistory } from "../history/record"
import { workOutDay, type DayResult } from "./day.rules"
import { findClosing, lastClosedMonth, whileMonthOpen } from "./month-lock"
import { loadCalendar } from "./work-calendar"

const orgOf = (workspace: Workspace) => workspace.access.organisation.id

export type AttendanceDay = DayResult & {
  date: IsoDate
  branchId: string
  kind: DayKind
}
export type AttendanceMonth = {
  days: AttendanceDay[]
  totals: {
    present: number
    leave: number
    absent: number
    lateDays: number
    overtimeMinutes: number
    missing: number
  }
}

// ---------- Working out a month ----------

/** Every day of the month that the person works or worked here. Days to come are left out. */
export async function loadMonth(
  workspace: Workspace,
  people: Pick<Employee, "id" | "joinedOn" | "lastDay">[],
  month: string
): Promise<Map<string, AttendanceMonth>> {
  if (people.length === 0) return new Map()
  const closing = await findClosing(workspace, month)
  const days = closing
    ? await readClosedDays(
        workspace,
        closing.id,
        people.map((person) => person.id)
      )
    : await workOutMonth(workspace, people, month)
  return new Map(
    people.map(({ id }) => {
      const own = days.get(id) ?? []
      return [id, { days: own, totals: totalsOf(own) }]
    })
  )
}

function totalsOf(days: AttendanceDay[]): AttendanceMonth["totals"] {
  const over = days.filter((day) => day.state !== "open")
  const add = (value: (day: AttendanceDay) => number) =>
    over.reduce((sum, day) => sum + value(day), 0)
  return {
    present: add((day) => day.present),
    leave: days.reduce((sum, day) => sum + day.paidLeave + day.unpaidLeave, 0),
    absent: add((day) => (day.state === "missing" ? 0 : day.absent)),
    lateDays: add((day) => (day.lateMinutes > 0 ? 1 : 0)),
    overtimeMinutes: add((day) => day.overtimeMinutes),
    missing: add((day) => (day.state === "missing" ? 1 : 0)),
  }
}

const withKind = (day: Omit<AttendanceDay, "kind">): AttendanceDay => ({
  ...day,
  kind: dayKind(day),
})

/** Nobody was absent before the organisation began to use the app. See 0011_attendance_start.sql. */
async function findStart({ tx }: Workspace): Promise<IsoDate> {
  const { rows } = await tx.execute<{ day: IsoDate }>(
    sql`select attendance_first_day()::text as day`
  )
  return rows[0].day
}

async function workOutMonth(
  workspace: Workspace,
  people: Pick<Employee, "id" | "joinedOn" | "lastDay">[],
  month: string
): Promise<Map<string, AttendanceDay[]>> {
  const from = `${month}-01`
  const to = endOfMonth(from)
  const today = todayInIndia()
  const now = new Date()
  const ids = people.map((person) => person.id)
  const calendar = await loadCalendar(workspace, ids, from, to)
  const facts = await loadFacts(workspace, ids, from, to)
  const start = await findStart(workspace)

  return new Map(
    people.map((person) => {
      const first = [from, start, person.joinedOn].sort()[2]
      const last = [to, today, person.lastDay ?? to].sort()[0]
      const own = facts.get(person.id)
      const days: AttendanceDay[] = []
      for (let date = first; date <= last; date = addDays(date, 1)) {
        const { begins, ends } = calendar.windowOf(person.id, date)
        const leave = own?.leave.get(date)
        const result = workOutDay({
          date,
          shift: calendar.shiftOf(person.id, date),
          isHoliday: calendar.holidayOf(person.id, date) !== null,
          paidLeave: leave?.paid ?? 0,
          unpaidLeave: leave?.unpaid ?? 0,
          punches: own?.punches.filter((at) => at >= begins && at < ends) ?? [],
          correction: own?.corrections.get(date) ?? null,
          isOver: now >= ends,
        })
        days.push(
          withKind({ ...result, date, branchId: calendar.branchOf(person.id, date) })
        )
      }
      return [person.id, days]
    })
  )
}

type Facts = {
  punches: Date[]
  corrections: Map<IsoDate, { cameAt: Date | null; leftAt: Date | null }>
  leave: Map<IsoDate, { paid: number; unpaid: number }>
}

async function loadFacts(
  { tx, access }: Workspace,
  ids: string[],
  from: IsoDate,
  to: IsoDate
): Promise<Map<string, Facts>> {
  const orgId = access.organisation.id
  const facts = new Map<string, Facts>(
    ids.map((id) => [id, { punches: [], corrections: new Map(), leave: new Map() }])
  )
  // A night shift of the last day ends in the next month.
  const punched = await tx
    .select({ employeeId: punches.employeeId, at: punches.at })
    .from(punches)
    .where(
      and(
        eq(punches.orgId, orgId),
        inArray(punches.employeeId, ids),
        sql`${punches.at} >= ${momentOf(addDays(from, -1), 0)} and ${punches.at} < ${momentOf(addDays(to, 2), 0)}`
      )
    )
    .orderBy(punches.at)
  for (const { employeeId, at } of punched) facts.get(employeeId)!.punches.push(at)

  const corrected = await tx
    .select()
    .from(attendanceCorrections)
    .where(
      and(
        eq(attendanceCorrections.orgId, orgId),
        inArray(attendanceCorrections.employeeId, ids),
        eq(attendanceCorrections.status, "approved"),
        sql`${attendanceCorrections.date} between ${from} and ${to}`
      )
    )
    .orderBy(attendanceCorrections.id)
  // The latest one is set last, so it wins.
  for (const { employeeId, date, cameAt, leftAt } of corrected)
    facts.get(employeeId)!.corrections.set(date, { cameAt, leftAt })

  const { rows } = await tx.execute<{
    employee_id: string
    date: IsoDate
    paid: number
    unpaid: number
  }>(sql`
    select d.employee_id, d.date::text as date, count(*) filter (where t.paid)::int as paid,
      count(*) filter (where not t.paid)::int as unpaid
    from leave_days d join leave_requests r on r.id = d.request_id join leave_types t on t.id = r.leave_type_id
    where d.org_id = ${orgId} and d.active and r.status = 'approved' and d.date between ${from} and ${to}
      and d.employee_id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `
      )})
    group by 1, 2`)
  for (const row of rows)
    facts
      .get(row.employee_id)!
      .leave.set(row.date, { paid: row.paid, unpaid: row.unpaid })
  return facts
}

async function readClosedDays(
  { tx }: Workspace,
  closingId: string,
  ids: string[]
): Promise<Map<string, AttendanceDay[]>> {
  const rows = await tx
    .select()
    .from(attendanceDays)
    .where(
      and(
        eq(attendanceDays.closingId, closingId),
        inArray(attendanceDays.employeeId, ids)
      )
    )
    .orderBy(attendanceDays.date)
  const days = new Map<string, AttendanceDay[]>()
  for (const { employeeId, ...row } of rows) {
    const own = days.get(employeeId) ?? []
    own.push(withKind({ ...row, state: "over" }))
    days.set(employeeId, own)
  }
  return days
}

// ---------- Checking in ----------

const PAUSE_SECONDS = 60

/** Notes that the person came or went, right now. */
export async function checkIn(workspace: Workspace, me: Employee) {
  const { tx, access } = workspace
  const employee = await lockEmployee(workspace, me.id)
  const today = todayInIndia()
  if (employee.joinedOn > today || (employee.lastDay && employee.lastDay < today))
    throw new AppError("NOT_ALLOWED", "You do not work here today.")
  const now = new Date()
  const [last] = await tx
    .select({ at: sql<Date>`max(${punches.at})`.mapWith(punches.at) })
    .from(punches)
    .where(eq(punches.employeeId, employee.id))
  // A second tap by accident would look like going home again.
  if (last.at && now.getTime() - last.at.getTime() < PAUSE_SECONDS * 1000)
    throw new AppError("CONFLICT", "You did this just now. Wait a minute.")
  await whileMonthOpen(async () =>
    tx.insert(punches).values({
      orgId: orgOf(workspace),
      employeeId: employee.id,
      at: now,
      source: "self",
      createdBy: access.user.id,
    })
  )
}

/** Lines of a file from a check-in device. Lines that are already there are not added twice. */
export async function importPunches(
  workspace: Workspace,
  rows: PunchRow[],
  isFirst: boolean
): Promise<{ added: number; known: number; unknownCodes: string[] }> {
  const { tx, access } = workspace
  const codes = [...new Set(rows.map((row) => row.code.toUpperCase()))]
  const found = await tx
    .select({ id: employees.id, code: employees.code })
    .from(employees)
    .where(
      and(
        eq(employees.orgId, orgOf(workspace)),
        inArray(sql`upper(${employees.code})`, codes),
        whereAllowed(workspace, "attendance.add", employees.branchId)
      )
    )
  const byCode = new Map(found.map(({ id, code }) => [code.toUpperCase(), id]))
  const values = rows.flatMap((row) => {
    const employeeId = byCode.get(row.code.toUpperCase())
    if (!employeeId) return []
    return [
      {
        orgId: orgOf(workspace),
        employeeId,
        at: momentOf(row.date, row.time),
        source: "device" as const,
        createdBy: access.user.id,
      },
    ]
  })
  const added =
    values.length === 0
      ? []
      : await whileMonthOpen(async () =>
          tx
            .insert(punches)
            .values(values)
            .onConflictDoNothing()
            .returning({ id: punches.id })
        )
  if (isFirst)
    await recordHistory(workspace, {
      action: "attendance.imported",
      entityType: "attendance",
      label: "Check-ins from a device",
    })
  return {
    added: added.length,
    known: values.length - added.length,
    unknownCodes: codes.filter((code) => !byCode.has(code)),
  }
}

// ---------- Corrections ----------

type Correction = typeof attendanceCorrections.$inferSelect

const describeTimes = ({ cameAt, leftAt }: Pick<Correction, "cameAt" | "leftAt">) =>
  cameAt && leftAt
    ? `${formatClock(clockOf(cameAt))} to ${formatClock(clockOf(leftAt))}`
    : "Was not there"

/** People ask for their own day, and their manager decides. HR corrects other people directly. */
export async function correctDay(
  workspace: Workspace,
  employeeId: string,
  values: CorrectionValues
): Promise<Correction["status"]> {
  const { tx, access } = workspace
  const employee = await lockEmployee(workspace, employeeId)
  const isOwn = employee.userId === access.user.id
  if (!isOwn && !access.can("attendance.edit", employee.branchId)) throw notAllowed()
  const { date, cameAt, leftAt, reason } = values
  if (date < employee.joinedOn || (employee.lastDay && date > employee.lastDay))
    throw new AppError("INVALID", "They did not work here on this day.", "date")
  const waiting = await tx.$count(
    attendanceCorrections,
    and(
      eq(attendanceCorrections.employeeId, employeeId),
      eq(attendanceCorrections.date, date),
      eq(attendanceCorrections.status, "approval")
    )
  )
  if (waiting > 0)
    throw new AppError(
      "CONFLICT",
      "A correction of this day already waits for approval.",
      "date"
    )

  const [correction] = await whileMonthOpen(async () =>
    tx
      .insert(attendanceCorrections)
      .values({
        orgId: orgOf(workspace),
        employeeId,
        date,
        cameAt: cameAt === null ? null : momentOf(date, cameAt),
        // Leaving before coming means the next morning.
        leftAt:
          leftAt === null
            ? null
            : momentOf(date, leftAt <= cameAt! ? leftAt + 1440 : leftAt),
        reason,
        status: "approval",
        createdBy: access.user.id,
      })
      .returning()
  )
  checkReachable(workspace, employee)
  const waits = await requestApproval(workspace, {
    kind: "attendance",
    subjectId: correction.id,
    subjectVersion: 1,
    branchId: employee.branchId,
    title: `Attendance of ${employee.name}`,
    amount: null,
    otherwise: isOwn
      ? await askManager(workspace, "attendance", employee.branchId)
      : undefined,
  })
  if (waits) return "approval"
  await finishCorrection(workspace, correction, "approved")
  return "approved"
}

/** An approval lives in a branch. Without a role there the person could not even see their request. */
export function checkReachable({ access, scope }: Workspace, employee: Employee) {
  const inView = scope === "all" || scope.includes(employee.branchId)
  if (inView && access.branches.some((branch) => branch.id === employee.branchId)) return
  throw new AppError(
    "NOT_ALLOWED",
    "Your sign-in has no role in the branch you work in. Ask HR to give you one."
  )
}

async function finishCorrection(
  workspace: Workspace,
  correction: Correction,
  status: "approved" | "stopped"
) {
  await whileMonthOpen(async () =>
    workspace.tx
      .update(attendanceCorrections)
      .set({ status })
      .where(eq(attendanceCorrections.id, correction.id))
  )
  if (status !== "approved") return
  const employee = await lockEmployee(workspace, correction.employeeId)
  await recordHistory(workspace, {
    action: "attendance.corrected",
    entityType: "employee",
    entityId: employee.id,
    label: `${employee.name} (${employee.code})`,
    branchId: employee.branchId,
    changes: [
      { field: "Day", before: null, after: formatDate(correction.date) },
      { field: "Times", before: null, after: describeTimes(correction) },
    ],
  })
}

async function findCorrection(workspace: Workspace, id: string): Promise<Correction> {
  const [correction] = await workspace.tx
    .select()
    .from(attendanceCorrections)
    .where(
      and(
        eq(attendanceCorrections.orgId, orgOf(workspace)),
        eq(attendanceCorrections.id, id)
      )
    )
    .for("update")
  if (!correction) throw notFound("The correction")
  return correction
}

export async function withdrawCorrection(workspace: Workspace, id: string) {
  await withdrawRequest(workspace, "attendance", id)
  const correction = await findCorrection(workspace, id)
  if (correction.createdBy !== workspace.access.user.id) throw notAllowed()
  await finishCorrection(workspace, correction, "stopped")
}

registerApprovalSubject("attendance", {
  sensitive: false,
  onApproved: async (workspace, id) => {
    const correction = await findCorrection(workspace, id)
    if (correction.status !== "approval")
      throw new AppError("CONFLICT", "This correction is already finished.")
    await finishCorrection(workspace, correction, "approved")
  },
  onStopped: async (workspace, id) => {
    await finishCorrection(workspace, await findCorrection(workspace, id), "stopped")
  },
  describe: async (workspace, id) => {
    const correction = await findCorrection(workspace, id)
    const employee = await lockEmployee(workspace, correction.employeeId)
    const month = await loadMonth(workspace, [employee], correction.date.slice(0, 7))
    const now = month.get(employee.id)!.days.find((day) => day.date === correction.date)
    return {
      summary: correction.reason,
      path: recordPath(workspace, employee),
      details: [
        { label: "Day", value: formatDate(correction.date) },
        {
          label: "Times",
          value: describeTimes(correction),
          before: now?.cameAt
            ? `${formatClock(clockOf(now.cameAt))} to ${now.leftAt ? formatClock(clockOf(now.leftAt)) : "nothing"}`
            : "No check-in",
        },
      ],
    }
  },
})

/** Corrections of one person that still wait. */
export async function listWaitingCorrections({ tx }: Workspace, employeeId: string) {
  return tx
    .select()
    .from(attendanceCorrections)
    .where(
      and(
        eq(attendanceCorrections.employeeId, employeeId),
        eq(attendanceCorrections.status, "approval")
      )
    )
    .orderBy(attendanceCorrections.date)
}

// ---------- Closing a month ----------

/** Everyone who worked here on at least one day of the month. */
function peopleOf({ tx, access }: Workspace, month: string) {
  return tx
    .select()
    .from(employees)
    .where(and(eq(employees.orgId, access.organisation.id), workedIn(month)))
    .orderBy(employees.id)
}

/** What still has to be done before a month can be closed. Empty when it is ready. */
export async function findOpenPoints(
  workspace: Workspace,
  month: string
): Promise<{ text: string; employeeId: string | null }[]> {
  const from = `${month}-01`
  const to = endOfMonth(from)
  const points: { text: string; employeeId: string | null }[] = []
  if (todayInIndia() <= to)
    points.push({ text: `${formatMonth(month)} is not over yet.`, employeeId: null })
  const people = await peopleOf(workspace, month)
  const days = await loadMonth(workspace, people, month)
  for (const { id, name } of people) {
    const { missing } = days.get(id)!.totals
    if (missing > 0)
      points.push({
        text: `${name} has ${missing} ${missing === 1 ? "day" : "days"} without a check-out.`,
        employeeId: id,
      })
  }
  const { rows } = await workspace.tx.execute<{
    id: string
    name: string
    what: string
  }>(sql`
    select distinct e.id, e.name, 'leave' as what from leave_days d
      join leave_requests r on r.id = d.request_id join employees e on e.id = d.employee_id
      where d.org_id = ${orgOf(workspace)} and d.active and r.status = 'approval' and d.date between ${from} and ${to}
    union all
    select distinct e.id, e.name, 'a correction' from attendance_corrections c join employees e on e.id = c.employee_id
      where c.org_id = ${orgOf(workspace)} and c.status = 'approval' and c.date between ${from} and ${to}`)
  for (const { id, name, what } of rows)
    points.push({
      text: `${name} asked for ${what}, and nobody has decided yet.`,
      employeeId: id,
    })
  return points
}

/** Freezes every day of the month, so that pay is worked out from days that stay as they are. */
export async function closeMonth(workspace: Workspace, month: string) {
  const { tx, access } = workspace
  if (await findClosing(workspace, month))
    throw new AppError("CONFLICT", `${formatMonth(month)} is already closed.`)
  const last = await lastClosedMonth(workspace)
  if (last && month < last)
    throw new AppError(
      "CONFLICT",
      `${formatMonth(last)} is closed, so earlier months stay as they are.`
    )
  // The people first and then the month, in the same order as every correction and every leave.
  // Otherwise the two could wait for each other in a circle.
  await peopleOf(workspace, month).for("key share")
  // From here on nothing can change the month any more. See 0010_people_security.sql.
  await tx.execute(
    sql`select pg_advisory_xact_lock(attendance_lock_key(${orgOf(workspace)}, ${month}))`
  )
  const [point] = await findOpenPoints(workspace, month)
  if (point) throw new AppError("CONFLICT", point.text)
  const people = await peopleOf(workspace, month)
  const days = await loadMonth(workspace, people, month)
  const [closing] = await tx
    .insert(attendanceMonths)
    .values({ orgId: orgOf(workspace), month, closedBy: access.user.id })
    .returning()
  const rows = people.flatMap(({ id }) =>
    days.get(id)!.days.map(({ kind, state, ...day }) => {
      void kind
      void state
      return { ...day, orgId: orgOf(workspace), closingId: closing.id, employeeId: id }
    })
  )
  for (let start = 0; start < rows.length; start += 1000)
    await tx.insert(attendanceDays).values(rows.slice(start, start + 1000))
  await recordHistory(workspace, {
    action: "attendance.closed",
    entityType: "attendance",
    entityId: closing.id,
    label: formatMonth(month),
    changes: [{ field: "Employees", before: null, after: String(people.length) }],
  })
}

export async function reopenMonth(workspace: Workspace, month: string, reason: string) {
  const closing = await findClosing(workspace, month)
  if (!closing) throw new AppError("CONFLICT", `${formatMonth(month)} is not closed.`)
  if ((await lastClosedMonth(workspace)) !== month)
    throw new AppError("CONFLICT", "Only the last closed month can be opened again.")
  await workspace.tx
    .update(attendanceMonths)
    .set({ reopenedAt: new Date() })
    .where(eq(attendanceMonths.id, closing.id))
  await recordHistory(workspace, {
    action: "attendance.reopened",
    entityType: "attendance",
    entityId: closing.id,
    label: formatMonth(month),
    changes: [{ field: "Reason", before: null, after: reason }],
  })
}
