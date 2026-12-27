import "server-only"
import { and, asc, eq, isNull, or, sql, type SQL } from "drizzle-orm"
import { endOfMonth, formatDate, todayInIndia, type IsoDate } from "@/shared/dates"
import type {
  LeavingValues,
  MoveValues,
  NewEmployeeValues,
  PersonValues,
} from "@/shared/people/people.schema"
import { employeeStatus, type EmployeeStatus } from "@/shared/people/status"
import { USUAL_TASKS } from "@/shared/people/tasks"
import {
  branches,
  departments,
  employeePostings,
  employees,
  employeeTasks,
} from "../../db/schema"
import { outerColumn } from "../../db/outer-column"
import { AppError, isUniqueViolation, notAllowed, notFound } from "../../errors"
import {
  contains,
  pageAfter,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import type { Workspace } from "../access/workspace"
import { refuseClosedMonth } from "../attendance/month-lock"
import { loadCalendar } from "../attendance/work-calendar"
import { findChanges, recordHistory } from "../history/record"
import { extraOf } from "./extra.service"
import { giveLeaveDue } from "../leave/balances.service"
import { findBranch } from "../organisation/organisation.service"

export type Employee = typeof employees.$inferSelect
const orgOf = (workspace: Workspace) => workspace.access.organisation.id

// ---------- For this and other modules ----------

/** Holds the record until the change is done. Two requests for leave then count one after the other. */
export async function lockEmployee(workspace: Workspace, id: string): Promise<Employee> {
  const [employee] = await workspace.tx
    .select()
    .from(employees)
    .where(and(eq(employees.orgId, orgOf(workspace)), eq(employees.id, id)))
    .for("update")
  if (!employee) throw notFound("The employee")
  return employee
}

/** The record of the person who is signed in, or nothing when they are not an employee here. */
export async function findMe({ tx, access }: Workspace): Promise<Employee | null> {
  const [me] = await tx
    .select()
    .from(employees)
    .where(
      and(
        eq(employees.orgId, access.organisation.id),
        eq(employees.userId, access.user.id)
      )
    )
  return me ?? null
}

export async function requireMe(workspace: Workspace): Promise<Employee> {
  const me = await findMe(workspace)
  if (!me)
    throw new AppError(
      "NOT_FOUND",
      "You are not in the list of employees here. Ask HR to add you with the email you sign in with."
    )
  return me
}

export async function managersOf(
  { tx }: Workspace,
  ids: string[]
): Promise<Map<string, { id: string; name: string }>> {
  if (ids.length === 0) return new Map()
  const { rows } = await tx.execute<{
    employee_id: string
    manager_id: string | null
    name: string
  }>(
    sql`select employee_id, manager_id, name from managers_of(array[${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `
    )}])`
  )
  return new Map(
    rows.flatMap((row) =>
      row.manager_id ? [[row.employee_id, { id: row.manager_id, name: row.name }]] : []
    )
  )
}

function record(
  workspace: Workspace,
  employee: Pick<Employee, "id" | "name" | "code" | "branchId">,
  what: string,
  changes: ReturnType<typeof findChanges> = []
) {
  return recordHistory(workspace, {
    action: `employee.${what}`,
    entityType: "employee",
    entityId: employee.id,
    label: `${employee.name} (${employee.code})`,
    branchId: employee.branchId,
    changes,
  })
}

// ---------- Joining ----------

export async function addEmployee(
  workspace: Workspace,
  values: NewEmployeeValues
): Promise<string> {
  const { tx, access } = workspace
  const { branchId, departmentId, jobTitle, managerId, code, ...person } = values
  if (!access.can("employee.add", branchId)) throw notAllowed()
  await refuseClosedMonth(workspace, values.joinedOn, "joinedOn")
  const branch = await findBranch(workspace, branchId, true)
  await checkPosting(workspace, null, { departmentId, managerId })
  const orgId = orgOf(workspace)
  const employee = await savingEmployee(async () => {
    const [added] = await tx
      .insert(employees)
      .values({
        ...person,
        orgId,
        branchId,
        code: code || (await nextCode(workspace, branch.code)),
        // Without a probation the person is a full member of the team at once.
        confirmedOn: values.probationUntil ? null : values.joinedOn,
      })
      .returning()
    return added
  })
  await tx.insert(employeePostings).values({
    orgId,
    employeeId: employee.id,
    startsOn: values.joinedOn,
    branchId,
    departmentId,
    jobTitle,
    managerId,
  })
  await addTasks(workspace, employee.id, "joining")
  await tx.execute(sql`select link_employees()`)
  await giveLeaveDue(workspace, [employee.id])
  await record(workspace, employee, "added", [
    { field: "Branch", before: null, after: branch.name },
    { field: "Job title", before: null, after: jobTitle },
    { field: "Joined", before: null, after: formatDate(employee.joinedOn) },
  ])
  return employee.id
}

/** "CHN-014" after "CHN-013". */
async function nextCode({ tx, access }: Workspace, branchCode: string): Promise<string> {
  // Two people adding somebody at the same moment take turns, or both would get this number.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`employee-code ${access.organisation.id}`}, 0))`
  )
  const { rows } = await tx.execute<{ last: number }>(sql`
    select coalesce(max(substring(code from '\\d+$')::int), 0) as last from employees
    where org_id = ${access.organisation.id} and code ~ ${`^${branchCode}-\\d{1,6}$`}`)
  return `${branchCode}-${String(rows[0].last + 1).padStart(3, "0")}`
}

async function savingEmployee<Result>(work: () => Promise<Result>): Promise<Result> {
  try {
    return await work()
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    const cause = (error as { cause?: { constraint?: string } }).cause
    const isEmail = cause?.constraint === "employees_email"
    throw new AppError(
      "CONFLICT",
      isEmail
        ? "Another employee has this email."
        : "Another employee has this code. Use a different one.",
      isEmail ? "email" : "code"
    )
  }
}

async function checkPosting(
  workspace: Workspace,
  employeeId: string | null,
  { departmentId, managerId }: { departmentId: string | null; managerId: string | null }
) {
  const { tx } = workspace
  if (departmentId) {
    const count = await tx.$count(
      departments,
      and(
        eq(departments.orgId, orgOf(workspace)),
        eq(departments.id, departmentId),
        isNull(departments.closedAt)
      )
    )
    if (count === 0) throw notFound("The department")
  }
  if (!managerId) return
  const count = await tx.$count(
    employees,
    and(eq(employees.orgId, orgOf(workspace)), eq(employees.id, managerId))
  )
  if (count === 0) throw notFound("The manager")
  // Upwards from the manager. Reaching the person again would be a circle.
  let current: string | undefined = managerId
  for (let step = 0; current && step < 50; step++) {
    if (current === employeeId)
      throw new AppError(
        "INVALID",
        "This person already reports to them, directly or through others.",
        "managerId"
      )
    current = (await managersOf(workspace, [current])).get(current)?.id
  }
}

async function addTasks(
  workspace: Workspace,
  employeeId: string,
  kind: keyof typeof USUAL_TASKS
) {
  await workspace.tx.insert(employeeTasks).values(
    USUAL_TASKS[kind].map((title) => ({
      orgId: orgOf(workspace),
      employeeId,
      kind,
      title,
    }))
  )
}

// ---------- Changes ----------

async function lockForChange(
  workspace: Workspace,
  id: string,
  right: "employee.edit" | "employee.delete" = "employee.edit"
): Promise<Employee> {
  const employee = await lockEmployee(workspace, id)
  if (!workspace.access.can(right, employee.branchId)) throw notAllowed()
  return employee
}

const PUBLIC = { name: "Name", email: "Email", phone: "Phone" }
const PRIVATE = {
  address: "Address",
  birthDate: "Date of birth",
  emergencyName: "Emergency contact",
  emergencyPhone: "Emergency phone",
}

export async function changePerson(
  workspace: Workspace,
  id: string,
  values: PersonValues
) {
  const { tx } = workspace
  const before = await lockForChange(workspace, id)
  // A new email can belong to another sign-in. The next one that proves it is joined again.
  const sameEmail = before.email === values.email
  await savingEmployee(() =>
    tx
      .update(employees)
      .set({ ...values, ...(!sameEmail && { userId: null }) })
      .where(eq(employees.id, id))
  )
  if (!sameEmail) await tx.execute(sql`select link_employees()`)
  const changes = [
    ...findChanges(PUBLIC, before, values),
    // History is read by more people than these details are for.
    ...findChanges(PRIVATE, before, values).map(({ field }) => ({
      field,
      before: null,
      after: "Changed",
    })),
  ]
  if (changes.length > 0)
    await record(workspace, { ...before, name: values.name }, "changed", changes)
}

/** Another branch, department, job or manager from a day on. Earlier days keep what they had. */
export async function moveEmployee(workspace: Workspace, id: string, values: MoveValues) {
  const { tx, access } = workspace
  const employee = await lockForChange(workspace, id)
  if (!access.can("employee.edit", values.branchId)) throw notAllowed()
  const today = todayInIndia()
  if (values.startsOn > today)
    throw new AppError(
      "INVALID",
      "Enter a move on its first day, not before.",
      "startsOn"
    )
  if (employeeStatus(employee, today) === "left")
    throw new AppError("CONFLICT", "This person has left.")
  await refuseClosedMonth(workspace, values.startsOn, "startsOn")
  await findBranch(workspace, values.branchId, true)
  const before = await currentPosting(workspace, id)
  // A manager who stays may work in a branch that this person cannot see.
  const managerId = values.managerId === before?.managerId ? null : values.managerId
  await checkPosting(workspace, id, { ...values, managerId })
  if (before && values.startsOn <= before.startsOn)
    throw new AppError(
      "INVALID",
      `The last change was on ${formatDate(before.startsOn)}. Use a later day.`,
      "startsOn"
    )
  await tx
    .insert(employeePostings)
    .values({ ...values, orgId: orgOf(workspace), employeeId: id })
  const after = await currentPosting(workspace, id)
  await tx
    .update(employees)
    .set({ branchId: values.branchId })
    .where(eq(employees.id, id))
  await record(workspace, { ...employee, branchId: values.branchId }, "moved", [
    { field: "From", before: null, after: formatDate(values.startsOn) },
    ...findChanges(
      {
        branch: "Branch",
        department: "Department",
        jobTitle: "Job title",
        manager: "Reports to",
      },
      before ?? {},
      after!
    ),
  ])
}

async function currentPosting(workspace: Workspace, employeeId: string) {
  const [posting] = await listPostings(workspace, employeeId)
  return posting
}

/** The newest first. */
async function listPostings({ tx }: Workspace, employeeId: string) {
  const { rows } = await tx.execute<{
    startsOn: IsoDate
    branchId: string
    branch: string
    departmentId: string | null
    department: string | null
    jobTitle: string
    managerId: string | null
    manager: string | null
  }>(sql`
    select p.starts_on::text as "startsOn", p.branch_id as "branchId",
      coalesce((select name from organisation_branches() b where b.id = p.branch_id), 'Another branch') as branch,
      p.department_id as "departmentId", d.name as department, p.job_title as "jobTitle",
      p.manager_id as "managerId", m.name as manager
    from employee_postings p left join departments d on d.id = p.department_id
      left join employees m on m.id = p.manager_id
    where p.employee_id = ${employeeId} order by p.starts_on desc`)
  return rows
}

export async function confirmEmployee(workspace: Workspace, id: string, on: IsoDate) {
  const employee = await lockForChange(workspace, id)
  if (employee.confirmedOn)
    throw new AppError("CONFLICT", "This person is already confirmed.")
  if (on < employee.joinedOn || on > todayInIndia())
    throw new AppError(
      "INVALID",
      "Use a day since they joined, and not after today.",
      "on"
    )
  await workspace.tx
    .update(employees)
    .set({ confirmedOn: on })
    .where(eq(employees.id, id))
  await record(workspace, employee, "confirmed", [
    { field: "On", before: null, after: formatDate(on) },
  ])
}

/** Notes that someone leaves. Without values they stay after all. */
export async function setLeaving(
  workspace: Workspace,
  id: string,
  values: LeavingValues | null
) {
  const { tx } = workspace
  const employee = await lockForChange(workspace, id, "employee.delete")
  if (employeeStatus(employee, todayInIndia()) === "left")
    throw new AppError(
      "CONFLICT",
      "This person has already left. Add them again if they come back."
    )
  if (values) {
    if (values.lastDay < employee.joinedOn)
      throw new AppError("INVALID", "This is before their first day.", "lastDay")
    await refuseClosedMonth(workspace, values.lastDay, "lastDay")
    const later = await tx.execute(sql`select 1 from leave_days
      where employee_id = ${id} and active and date > ${values.lastDay} limit 1`)
    if (later.rows.length > 0)
      throw new AppError(
        "CONFLICT",
        "They have leave after this day. Cancel that first.",
        "lastDay"
      )
  } else if (!employee.lastDay) return
  await tx
    .update(employees)
    .set(values ?? { resignedOn: null, lastDay: null })
    .where(eq(employees.id, id))
  if (values && !employee.lastDay) {
    const known = await tx.$count(
      employeeTasks,
      and(eq(employeeTasks.employeeId, id), eq(employeeTasks.kind, "leaving"))
    )
    if (known === 0) await addTasks(workspace, id, "leaving")
  }
  await record(
    workspace,
    employee,
    values ? "leaving" : "staying",
    values ? [{ field: "Last day", before: null, after: formatDate(values.lastDay) }] : []
  )
}

export async function setTaskDone(workspace: Workspace, taskId: string, done: boolean) {
  const { tx, access } = workspace
  const [task] = await tx
    .select()
    .from(employeeTasks)
    .where(and(eq(employeeTasks.orgId, orgOf(workspace)), eq(employeeTasks.id, taskId)))
  if (!task) throw notFound("The task")
  const employee = await lockForChange(workspace, task.employeeId)
  if ((task.doneAt !== null) === done) return
  await tx
    .update(employeeTasks)
    .set({ doneAt: done ? new Date() : null, doneBy: done ? access.user.id : null })
    .where(eq(employeeTasks.id, taskId))
  await record(workspace, employee, done ? "taskDone" : "taskOpen", [
    { field: "Task", before: null, after: task.title },
  ])
}

// ---------- Reading ----------

export type EmployeeSort = "name" | "code" | "joinedOn"
export const EMPLOYEE_VIEWS = ["here", "probation", "notice", "left"] as const
export type EmployeeView = (typeof EMPLOYEE_VIEWS)[number]

const SORT: Record<EmployeeSort, SortColumn> = {
  name: { column: employees.name, type: "text" },
  code: { column: employees.code, type: "text" },
  joinedOn: { column: employees.joinedOn, type: "date" },
}

function matchView(view: EmployeeView, today: IsoDate): SQL | undefined {
  const isHere = or(isNull(employees.lastDay), sql`${employees.lastDay} >= ${today}`)
  if (view === "left") return sql`${employees.lastDay} < ${today}`
  if (view === "notice") return sql`${employees.lastDay} >= ${today}`
  if (view === "probation") return and(isHere, isNull(employees.confirmedOn))
  return isHere
}

/** On at least one day of the month. */
export const workedIn = (month: string) =>
  and(
    sql`${employees.joinedOn} <= ${endOfMonth(`${month}-01`)}`,
    or(isNull(employees.lastDay), sql`${employees.lastDay} >= ${`${month}-01`}`)
  )

/** The job someone has today, or will start with. */
const nowIn = (column: SQL) => sql<string | null>`(
  select ${column} from ${employeePostings} p left join ${departments} d on d.id = p.department_id
  where p.employee_id = ${outerColumn(employees.id)} order by p.starts_on desc limit 1)`

export async function listEmployees(
  { tx, access }: Workspace,
  request: PageRequest<EmployeeSort> & {
    view?: EmployeeView | null
    /** Everyone who worked here in a month, instead of a view. */
    workedIn?: string
  }
) {
  const today = todayInIndia()
  const page = pageAfter(request, SORT, employees.id, {
    field: "name",
    descending: false,
  })
  const jobTitle = nowIn(sql`p.job_title`)
  const department = nowIn(sql`d.name`)
  const matches = and(
    eq(employees.orgId, access.organisation.id),
    request.workedIn
      ? workedIn(request.workedIn)
      : matchView(request.view ?? "here", today),
    request.search
      ? or(
          contains(employees.name, request.search),
          contains(employees.code, request.search),
          contains(jobTitle, request.search),
          contains(department, request.search)
        )
      : undefined
  )
  const total = await tx.$count(employees, matches)
  const rows = await tx
    .select({
      id: employees.id,
      code: employees.code,
      name: employees.name,
      joinedOn: employees.joinedOn,
      confirmedOn: employees.confirmedOn,
      lastDay: employees.lastDay,
      branch: branches.name,
      jobTitle,
      department,
      sortValue: page.sortValue,
    })
    .from(employees)
    .leftJoin(branches, eq(branches.id, employees.branchId))
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return page.finish(
    rows.map((row) => ({
      ...row,
      branch: row.branch ?? "",
      jobTitle: row.jobTitle ?? "",
      status: employeeStatus(row, today),
    })),
    total
  )
}

export type EmployeeProfile = Awaited<ReturnType<typeof describeEmployee>>

/** For HR and managers. Private details come only with the right to change them. */
/** Where to read more about a person. Empty for a manager whose role does not show employees. */
export const recordPath = ({ access }: Workspace, employee: Employee): string =>
  access.can("employee.view", employee.branchId) ? `/people/employees/${employee.id}` : ""

export async function getEmployee(workspace: Workspace, id: string) {
  const [employee] = await workspace.tx
    .select()
    .from(employees)
    .where(and(eq(employees.orgId, orgOf(workspace)), eq(employees.id, id)))
  if (!employee || !workspace.access.can("employee.view", employee.branchId))
    throw notFound("The employee")
  return describeEmployee(workspace, employee, {
    showsPrivate: workspace.access.can("employee.edit", employee.branchId),
  })
}

export async function describeEmployee(
  workspace: Workspace,
  employee: Employee,
  { showsPrivate }: { showsPrivate: boolean }
) {
  const { tx } = workspace
  const today = todayInIndia()
  const postings = await listPostings(workspace, employee.id)
  const calendar = await loadCalendar(workspace, [employee.id], today, today)
  const manager = (await managersOf(workspace, [employee.id])).get(employee.id)
  const tasks = showsPrivate
    ? await tx
        .select()
        .from(employeeTasks)
        .where(eq(employeeTasks.employeeId, employee.id))
        .orderBy(asc(employeeTasks.id))
    : []
  const status: EmployeeStatus = employeeStatus(employee, today)
  return {
    ...employee,
    shift: calendar.shiftOf(employee.id, today).name,
    status,
    hasSignIn: employee.userId !== null,
    manager: manager?.name ?? null,
    managerId: manager?.id ?? null,
    postings,
    tasks,
    private: showsPrivate
      ? {
          address: employee.address,
          birthDate: employee.birthDate,
          emergencyName: employee.emergencyName,
          emergencyPhone: employee.emergencyPhone,
          extra: extraOf(workspace, employee),
        }
      : null,
  }
}
