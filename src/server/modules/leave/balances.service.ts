import "server-only"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import { todayInIndia } from "@/shared/dates"
import type { HalfDays } from "@/shared/people/half-days"
import { employees, leaveEntries, leaveTypes } from "../../db/schema"
import type { Workspace } from "../access/workspace"
import { carriedOver, grantsDue } from "./leave.rules"

export type LeaveType = typeof leaveTypes.$inferSelect

export async function listLeaveTypes({ tx, access }: Workspace, onlyOpen = true) {
  return tx
    .select()
    .from(leaveTypes)
    .where(
      and(
        eq(leaveTypes.orgId, access.organisation.id),
        onlyOpen ? isNull(leaveTypes.closedAt) : undefined
      )
    )
    .orderBy(leaveTypes.id)
}

/**
 * Gives everyone the leave they should have by today. Can run as often as one likes: a period is
 * given once, and what goes along from last year is only brought up to date.
 */
export async function giveLeaveDue(workspace: Workspace, employeeIds?: string[]) {
  const { tx, access } = workspace
  const today = todayInIndia()
  const year = Number(today.slice(0, 4))
  const orgId = access.organisation.id
  // Held in the order of their ids, so that two runs cannot wait for each other in a circle.
  const people = await tx
    .select()
    .from(employees)
    .where(
      and(
        eq(employees.orgId, orgId),
        employeeIds ? inArray(employees.id, employeeIds) : undefined,
        sql`(${employees.lastDay} is null or ${employees.lastDay} >= ${today})`
      )
    )
    .orderBy(employees.id)
    .for("update")
  if (people.length === 0) return
  const types = (await listLeaveTypes(workspace)).filter((type) => type.paid)
  const given = people.flatMap((employee) =>
    types.flatMap((type) =>
      grantsDue(type, employee, today).map((grant) => ({
        orgId,
        employeeId: employee.id,
        leaveTypeId: type.id,
        year,
        kind: "given" as const,
        ...grant,
      }))
    )
  )
  for (let start = 0; start < given.length; start += 1000)
    await tx
      .insert(leaveEntries)
      .values(given.slice(start, start + 1000))
      .onConflictDoNothing()

  const carrying = types.filter((type) => type.carryMax > 0)
  if (carrying.length === 0) return
  const before = await sumBalances(
    workspace,
    people.map((person) => person.id),
    year - 1
  )
  const carried = await sumCarried(workspace, year)
  const changes = people.flatMap((employee) =>
    carrying.flatMap((type) => {
      const key = `${employee.id} ${type.id}`
      const last = before.get(key)
      if (!last || last.given === 0) return []
      const halfDays =
        carriedOver(last.given - last.taken, type.carryMax) - (carried.get(key) ?? 0)
      return halfDays === 0
        ? []
        : [
            {
              orgId,
              employeeId: employee.id,
              leaveTypeId: type.id,
              year,
              kind: "carried" as const,
              halfDays,
            },
          ]
    })
  )
  if (changes.length > 0) await tx.insert(leaveEntries).values(changes)
}

async function sumCarried({ tx, access }: Workspace, year: number) {
  const { rows } = await tx.execute<{ key: string; amount: number }>(sql`
    select employee_id || ' ' || leave_type_id as key, sum(half_days)::int as amount from leave_entries
    where org_id = ${access.organisation.id} and year = ${year} and kind = 'carried' group by 1`)
  return new Map(rows.map((row) => [row.key, row.amount]))
}

type Sums = { given: HalfDays; taken: HalfDays; waiting: HalfDays }

/** By "employee type". What waits for approval already counts as taken. */
async function sumBalances(
  { tx, access }: Workspace,
  employeeIds: string[],
  year: number
): Promise<Map<string, Sums>> {
  const ids = sql.join(
    employeeIds.map((id) => sql`${id}::uuid`),
    sql`, `
  )
  const { rows } = await tx.execute<Sums & { key: string }>(sql`
    select key, sum(given)::int as given, sum(taken)::int as taken, sum(waiting)::int as waiting from (
      select employee_id || ' ' || leave_type_id as key, half_days as given, 0 as taken, 0 as waiting
      from leave_entries where org_id = ${access.organisation.id} and year = ${year} and employee_id in (${ids})
      union all
      select d.employee_id || ' ' || r.leave_type_id, 0, 1, case when r.status = 'approval' then 1 else 0 end
      from leave_days d join leave_requests r on r.id = d.request_id
      where d.org_id = ${access.organisation.id} and d.active and d.employee_id in (${ids})
        and d.date between ${`${year}-01-01`} and ${`${year}-12-31`}
    ) both_sides group by key`)
  return new Map(rows.map(({ key, ...sums }) => [key, sums]))
}

export type LeaveBalance = Sums & {
  leaveTypeId: string
  name: string
  paid: boolean
  left: HalfDays
}

export async function balancesOf(
  workspace: Workspace,
  employeeIds: string[],
  year: number
): Promise<Map<string, LeaveBalance[]>> {
  if (employeeIds.length === 0) return new Map()
  const types = await listLeaveTypes(workspace, false)
  const sums = await sumBalances(workspace, employeeIds, year)
  return new Map(
    employeeIds.map((id) => [
      id,
      types.flatMap((type) => {
        const known = sums.get(`${id} ${type.id}`)
        // A kind of leave that is no longer used shows only for people who still have some.
        if (type.closedAt && !known) return []
        const { given, taken, waiting } = known ?? { given: 0, taken: 0, waiting: 0 }
        return [
          {
            leaveTypeId: type.id,
            name: type.name,
            paid: type.paid,
            given,
            taken,
            waiting,
            left: given - taken,
          },
        ]
      }),
    ])
  )
}
