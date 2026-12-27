import "server-only"
import { and, desc, eq, inArray, isNull, lte } from "drizzle-orm"
import { todayInIndia, type IsoDate } from "@/shared/dates"
import {
  BONUS_ELIGIBLE_UP_TO,
  bonusMonths,
  bonusOf,
  gratuityOf,
  leavePayOf,
  wagesOf,
} from "@/shared/payroll/settlement"
import { employees, payComponents, payExtras, salaries } from "../../db/schema"
import { notAllowed } from "../../errors"
import type { Workspace } from "../access/workspace"
import { lockEmployee } from "../employees/employees.service"
import { balancesOf, listLeaveTypes } from "../leave/balances.service"
import { addExtra, recordView } from "./salaries.service"

/** The wages of each of these people under the salary that stood on a day. */
async function wagesOn(
  { tx, access }: Workspace,
  employeeIds: string[],
  date: IsoDate
): Promise<Map<string, number>> {
  if (employeeIds.length === 0) return new Map()
  const orgId = access.organisation.id
  const counting = new Set(
    (
      await tx
        .select({ id: payComponents.id })
        .from(payComponents)
        .where(and(eq(payComponents.orgId, orgId), eq(payComponents.isWage, true)))
    ).map((row) => row.id)
  )
  const rows = await tx
    .select()
    .from(salaries)
    .where(
      and(
        eq(salaries.orgId, orgId),
        inArray(salaries.employeeId, employeeIds),
        eq(salaries.status, "approved"),
        lte(salaries.startsOn, date)
      )
    )
    .orderBy(desc(salaries.startsOn))
  const wages = new Map<string, number>()
  for (const salary of rows) {
    if (wages.has(salary.employeeId)) continue
    const counted = salary.lines
      .filter((line) => counting.has(line.componentId))
      .reduce((sum, line) => sum + line.amount, 0)
    wages.set(salary.employeeId, wagesOf(counted, salary.total))
  }
  return wages
}

/** What somebody who leaves would get, to be checked before it goes into the payroll. */
export async function getSettlement(
  workspace: Workspace,
  employeeId: string,
  lastDay: IsoDate,
  needsYears: number
) {
  const employee = await lockEmployee(workspace, employeeId)
  if (!workspace.access.can("salary.view", employee.branchId)) throw notAllowed()
  await recordView(workspace, employee)
  const wages = (await wagesOn(workspace, [employeeId], lastDay)).get(employeeId) ?? 0
  // Leave that carries over is the kind that is paid out.
  const carried = new Set(
    (await listLeaveTypes(workspace))
      .filter((type) => type.paid && type.carryMax > 0)
      .map((type) => type.id)
  )
  // Next year’s leave is not given yet, so a last day there is paid from what there is now.
  const year = Math.min(Number(lastDay.slice(0, 4)), Number(todayInIndia().slice(0, 4)))
  const balances = await balancesOf(workspace, [employeeId], year)
  const halfDays = (balances.get(employeeId) ?? [])
    .filter((balance) => carried.has(balance.leaveTypeId))
    .reduce((sum, balance) => sum + Math.max(0, balance.left), 0)
  const gratuity = gratuityOf(wages, employee.joinedOn, lastDay, needsYears)
  return {
    wages,
    joinedOn: employee.joinedOn,
    years: gratuity.years,
    months: gratuity.months,
    eligible: gratuity.eligible,
    gratuity: gratuity.amount,
    leaveDays: halfDays / 2,
    leavePay: leavePayOf(wages, halfDays / 2),
  }
}

export type BonusRequest = {
  /** The year in which the financial year began. */
  year: number
  rate: number
  limit: number
}

const bonusLabel = (year: number) =>
  `Statutory bonus ${year}-${String(year + 1).slice(2)}`

/** Everyone who is owed a bonus for a financial year, and how much. */
export async function listBonus(
  workspace: Workspace,
  { year, rate, limit }: BonusRequest
) {
  const { tx, access } = workspace
  const orgId = access.organisation.id
  const today = todayInIndia()
  const people = (
    await tx
      .select()
      .from(employees)
      .where(eq(employees.orgId, orgId))
      .orderBy(employees.name)
  ).filter((person) => access.can("salary.view", person.branchId))
  const ids = people.map((person) => person.id)
  const yearEnd = `${year + 1}-03-31`
  const wages = await wagesOn(workspace, ids, yearEnd < today ? yearEnd : today)
  const added = new Set(
    (
      await tx
        .select({ employeeId: payExtras.employeeId })
        .from(payExtras)
        .where(
          and(
            eq(payExtras.orgId, orgId),
            eq(payExtras.label, bonusLabel(year)),
            isNull(payExtras.removedAt)
          )
        )
    ).map((row) => row.employeeId)
  )
  return people.flatMap((person) => {
    const monthly = wages.get(person.id) ?? 0
    const months = bonusMonths(year, person.joinedOn, person.lastDay, today)
    if (months === 0 || monthly === 0 || monthly > BONUS_ELIGIBLE_UP_TO) return []
    return [
      {
        employeeId: person.id,
        name: `${person.name} (${person.code})`,
        lastDay: person.lastDay,
        userId: person.userId,
        months,
        wages: monthly,
        amount: bonusOf(monthly, months, rate, limit),
        added: added.has(person.id),
      },
    ]
  })
}

/** Puts the bonus of everyone who does not have it yet into one month's payroll. */
export async function addBonus(
  workspace: Workspace,
  request: BonusRequest,
  month: string
): Promise<number> {
  const { access } = workspace
  const owed = (await listBonus(workspace, request)).filter(
    (row) =>
      !row.added &&
      row.amount > 0 &&
      // Nobody writes their own pay, and those who left are settled on their own.
      (row.userId !== access.user.id || access.isOwner) &&
      (!row.lastDay || row.lastDay.slice(0, 7) >= month)
  )
  for (const row of owed)
    await addExtra(workspace, {
      employeeId: row.employeeId,
      month,
      kind: "bonus",
      label: bonusLabel(request.year),
      amount: row.amount,
    })
  return owed.length
}
