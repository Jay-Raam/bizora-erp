import "server-only"
import { and, eq, or, sql } from "drizzle-orm"
import { addDays, formatDate, todayInIndia, type IsoDate } from "@/shared/dates"
import { formatDays } from "@/shared/people/half-days"
import type { LeaveValues } from "@/shared/people/people.schema"
import { employees, leaveDays, leaveRequests, leaveTypes } from "../../db/schema"
import { AppError, isUniqueViolation, notAllowed, notFound } from "../../errors"
import {
  contains,
  pageAfter,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import { whereAllowed, type Workspace } from "../access/workspace"
import {
  askManager,
  requestApproval,
  withdrawRequest,
} from "../approvals/approvals.service"
import { registerApprovalSubject } from "../approvals/subjects"
import { checkReachable } from "../attendance/attendance.service"
import { whileMonthOpen } from "../attendance/month-lock"
import { loadCalendar } from "../attendance/work-calendar"
import { lockEmployee, recordPath, type Employee } from "../employees/employees.service"
import { recordHistory } from "../history/record"
import {
  balancesOf,
  giveLeaveDue,
  listLeaveTypes,
  type LeaveType,
} from "./balances.service"

type Request = typeof leaveRequests.$inferSelect
export type LeaveStatus = Request["status"]
const orgOf = (workspace: Workspace) => workspace.access.organisation.id
const conflict = (message: string, field?: string) =>
  new AppError("CONFLICT", message, field)

const describeRange = ({ from, to }: { from: IsoDate; to: IsoDate }) =>
  from === to ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`

/** People ask for their own leave, and their manager decides. HR enters leave of others directly. */
export async function requestLeave(
  workspace: Workspace,
  employeeId: string,
  values: LeaveValues
): Promise<{ id: string; status: LeaveStatus }> {
  const { tx, access } = workspace
  // Held until this is saved, so two requests cannot both use the same last day.
  const employee = await lockEmployee(workspace, employeeId)
  const isOwn = employee.userId === access.user.id
  if (!isOwn && !access.can("leave.add", employee.branchId)) throw notAllowed()
  checkReachable(workspace, employee)
  if (
    values.from < employee.joinedOn ||
    (employee.lastDay && values.to > employee.lastDay)
  )
    throw new AppError("INVALID", "This is outside the time they work here.", "from")
  const type = (await listLeaveTypes(workspace)).find(
    (entry) => entry.id === values.leaveTypeId
  )
  if (!type) throw notFound("The kind of leave")

  const halves = await findHalves(workspace, employee, values)
  if (halves.length === 0)
    throw new AppError("INVALID", "These are holidays or days off already.", "from")
  await checkEnoughLeft(workspace, employee, type, halves)

  const [request] = await tx
    .insert(leaveRequests)
    .values({
      orgId: orgOf(workspace),
      employeeId,
      leaveTypeId: type.id,
      from: values.from,
      to: values.to,
      halfDays: halves.length,
      reason: values.reason,
      status: "approval",
      createdBy: access.user.id,
    })
    .returning()
  try {
    await whileMonthOpen(async () =>
      tx.insert(leaveDays).values(
        halves.map((half) => ({
          ...half,
          orgId: orgOf(workspace),
          requestId: request.id,
          employeeId,
        }))
      )
    )
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw conflict("There is already leave on one of these days.", "from")
  }
  const waits = await requestApproval(workspace, {
    kind: "leave",
    subjectId: request.id,
    subjectVersion: 1,
    branchId: employee.branchId,
    title: `${type.name} of ${employee.name}, ${formatDays(halves.length)}`,
    amount: null,
    otherwise: isOwn
      ? await askManager(workspace, "leave", employee.branchId)
      : undefined,
  })
  if (waits) return { id: request.id, status: "approval" }
  await approve(workspace, request)
  return { id: request.id, status: "approved" }
}

type Half = { date: IsoDate; half: number }

/** Only days on which the person would have worked. */
async function findHalves(
  workspace: Workspace,
  employee: Employee,
  { from, to, part }: LeaveValues
): Promise<Half[]> {
  const calendar = await loadCalendar(workspace, [employee.id], from, to)
  const halves = { whole: [1, 2], first: [1], second: [2] }[part]
  const days: Half[] = []
  for (let date = from; date <= to; date = addDays(date, 1)) {
    if (calendar.isFree(employee.id, date)) continue
    days.push(...halves.map((half) => ({ date, half })))
  }
  return days
}

/** Next year's leave is not given yet. What comes all at once in January can be planned already. */
const plannedLeave = (type: LeaveType, year: number) =>
  type.paid && type.given === "yearly" && year > Number(todayInIndia().slice(0, 4))
    ? type.perYear
    : 0

async function checkEnoughLeft(
  workspace: Workspace,
  employee: Employee,
  type: LeaveType,
  halves: Half[]
) {
  if (!type.paid) return
  for (const year of new Set(halves.map(({ date }) => Number(date.slice(0, 4))))) {
    const wanted = halves.filter(({ date }) => Number(date.slice(0, 4)) === year).length
    const own = (await balancesOf(workspace, [employee.id], year)).get(employee.id)!
    const balance = own.find((entry) => entry.leaveTypeId === type.id)
    const planned = plannedLeave(type, year)
    const left = (balance?.left ?? 0) + planned
    if (wanted <= left) continue
    throw conflict(
      `Only ${formatDays(Math.max(0, left))} of ${type.name.toLowerCase()} left in ${year}, and this needs ${formatDays(wanted)}.`,
      "leaveTypeId"
    )
  }
}

async function lockRequest(workspace: Workspace, id: string): Promise<Request> {
  const [request] = await workspace.tx
    .select()
    .from(leaveRequests)
    .where(and(eq(leaveRequests.orgId, orgOf(workspace)), eq(leaveRequests.id, id)))
    .for("update")
  if (!request) throw notFound("The leave")
  return request
}

async function record(workspace: Workspace, request: Request, what: string) {
  const employee = await lockEmployee(workspace, request.employeeId)
  const [type] = await workspace.tx
    .select({ name: leaveTypes.name })
    .from(leaveTypes)
    .where(eq(leaveTypes.id, request.leaveTypeId))
  // Not the reason: it can be about somebody's health, and history has more readers.
  await recordHistory(workspace, {
    action: `leave.${what}`,
    entityType: "employee",
    entityId: employee.id,
    label: `${employee.name} (${employee.code})`,
    branchId: employee.branchId,
    changes: [
      { field: type.name, before: null, after: describeRange(request) },
      { field: "Days", before: null, after: formatDays(request.halfDays) },
    ],
  })
}

async function approve(workspace: Workspace, request: Request) {
  await workspace.tx
    .update(leaveRequests)
    .set({ status: "approved" })
    .where(eq(leaveRequests.id, request.id))
  await record(workspace, request, "approved")
  await updateNextYear(workspace, request)
}

/** Frees the days again. */
async function end(
  workspace: Workspace,
  request: Request,
  status: "stopped" | "cancelled"
) {
  await whileMonthOpen(async () =>
    workspace.tx
      .update(leaveDays)
      .set({ active: false })
      .where(and(eq(leaveDays.requestId, request.id), eq(leaveDays.active, true)))
  )
  await workspace.tx
    .update(leaveRequests)
    .set({ status })
    .where(eq(leaveRequests.id, request.id))
  await updateNextYear(workspace, request)
}

/** Leave of last year changes what came along into this year. */
async function updateNextYear(workspace: Workspace, request: Request) {
  if (request.from.slice(0, 4) < todayInIndia().slice(0, 4))
    await giveLeaveDue(workspace, [request.employeeId])
}

/** Takes back a request that nobody has decided yet. */
export async function withdrawLeave(workspace: Workspace, id: string) {
  await withdrawRequest(workspace, "leave", id)
  const request = await lockRequest(workspace, id)
  await checkMayChange(workspace, request)
  await end(workspace, request, "stopped")
  await record(workspace, request, "withdrawn")
}

/** People cancel leave that has not started. Later only HR can, because the days were lived. */
export async function cancelLeave(workspace: Workspace, id: string) {
  const request = await lockRequest(workspace, id)
  const isHr = await checkMayChange(workspace, request)
  if (request.status !== "approved")
    throw conflict("Only approved leave can be cancelled.")
  if (!isHr && request.from <= todayInIndia())
    throw conflict("This leave has started. Ask HR to change it.")
  await end(workspace, request, "cancelled")
  await record(workspace, request, "cancelled")
}

/** True when the person looks after leave there, false when it is their own leave. */
async function checkMayChange(workspace: Workspace, request: Request): Promise<boolean> {
  const employee = await lockEmployee(workspace, request.employeeId)
  if (workspace.access.can("leave.delete", employee.branchId)) return true
  if (employee.userId !== workspace.access.user.id) throw notAllowed()
  return false
}

registerApprovalSubject("leave", {
  sensitive: false,
  onApproved: async (workspace, id) => {
    const request = await lockRequest(workspace, id)
    if (request.status !== "approval") throw conflict("This leave is already finished.")
    await approve(workspace, request)
  },
  onStopped: async (workspace, id) => {
    await end(workspace, await lockRequest(workspace, id), "stopped")
  },
  describe: async (workspace, id) => {
    const request = await lockRequest(workspace, id)
    const employee = await lockEmployee(workspace, request.employeeId)
    const year = Number(request.from.slice(0, 4))
    const balance = (await balancesOf(workspace, [employee.id], year))
      .get(employee.id)!
      .find((entry) => entry.leaveTypeId === request.leaveTypeId)
    const type = (await listLeaveTypes(workspace, false)).find(
      (entry) => entry.id === request.leaveTypeId
    )!
    const away = await alsoAway(workspace, request, employee)
    return {
      summary: request.reason,
      path: recordPath(workspace, employee),
      details: [
        { label: "Days", value: describeRange(request) },
        { label: "Working days", value: formatDays(request.halfDays) },
        ...(balance?.paid
          ? [
              {
                label: `${balance.name} left afterwards`,
                value: formatDays(balance.left + plannedLeave(type, year)),
              },
            ]
          : []),
        {
          label: "Others away in these days",
          value: away.length > 0 ? away.join(", ") : "Nobody",
        },
      ],
    }
  },
})

/** Colleagues of the same branch with approved leave in these days. */
async function alsoAway({ tx }: Workspace, request: Request, employee: Employee) {
  const { rows } = await tx.execute<{ name: string }>(sql`
    select distinct e.name from leave_days d join leave_requests r on r.id = d.request_id
      join employees e on e.id = d.employee_id
    where d.org_id = ${request.orgId} and d.active and r.status = 'approved'
      and d.date between ${request.from} and ${request.to}
      and e.branch_id = ${employee.branchId} and e.id <> ${employee.id} order by e.name limit 10`)
  return rows.map((row) => row.name)
}

// ---------- Reading ----------

export type LeaveSort = "from" | "name"
export const LEAVE_VIEWS = ["all", "approval", "approved", "today"] as const
export type LeaveView = (typeof LEAVE_VIEWS)[number]

const SORT: Record<LeaveSort, SortColumn> = {
  from: { column: leaveRequests.from, type: "date" },
  name: { column: employees.name, type: "text" },
}

export async function listLeave(
  workspace: Workspace,
  request: PageRequest<LeaveSort> & {
    view?: LeaveView | null
    employeeId?: string | null
  }
) {
  const { tx } = workspace
  const today = todayInIndia()
  const page = pageAfter(request, SORT, leaveRequests.id, {
    field: "from",
    descending: true,
  })
  const view = request.view ?? "all"
  const matches = and(
    eq(leaveRequests.orgId, orgOf(workspace)),
    // A person's own list needs no right. Everyone else's does.
    request.employeeId
      ? eq(leaveRequests.employeeId, request.employeeId)
      : whereAllowed(workspace, "leave.view", employees.branchId),
    view === "approval" ? eq(leaveRequests.status, "approval") : undefined,
    view === "approved" ? eq(leaveRequests.status, "approved") : undefined,
    view === "today"
      ? and(
          eq(leaveRequests.status, "approved"),
          sql`${today} between ${leaveRequests.from} and ${leaveRequests.to}`
        )
      : undefined,
    request.search
      ? or(
          contains(employees.name, request.search),
          contains(leaveTypes.name, request.search)
        )
      : undefined
  )
  const from = () =>
    tx
      .select({ total: sql<number>`count(*)::int` })
      .from(leaveRequests)
      .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
      .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.leaveTypeId))
  const [{ total }] = await from().where(matches)
  const rows = await tx
    .select({
      id: leaveRequests.id,
      employeeId: leaveRequests.employeeId,
      name: employees.name,
      type: leaveTypes.name,
      from: leaveRequests.from,
      to: leaveRequests.to,
      halfDays: leaveRequests.halfDays,
      reason: leaveRequests.reason,
      status: leaveRequests.status,
      sortValue: page.sortValue,
    })
    .from(leaveRequests)
    .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
    .innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.leaveTypeId))
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return page.finish(rows, total)
}
