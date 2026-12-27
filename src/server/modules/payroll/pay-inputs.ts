import "server-only"
import { eq, sql } from "drizzle-orm"
import {
  addDays,
  addMonths,
  daysBetween,
  endOfMonth,
  financialYear,
  startOfFinancialYear,
  type IsoDate,
} from "@/shared/dates"
import type { ExtraKind } from "@/shared/payroll/extras"
import type { MonthRules } from "@/shared/payroll/rules.schema"
import type { TaxRegime } from "@/shared/payroll/payroll.schema"
import { payProfiles, type SalaryLine } from "../../db/schema"
import { AppError } from "../../errors"
import type { Workspace } from "../access/workspace"
import { findClosing } from "../attendance/month-lock"
import type { PayDay, PayFacts, SalaryPart } from "./payslip.rules"
import { profileOrNew, type PayProfile } from "./salaries.service"
import { findSettings, rulesOn } from "./settings.service"

/**
 * Reads everything a month of pay depends on, for everybody at once, and turns it into the plain
 * facts that payslip.rules.ts works with.
 */

export type PersonFacts = {
  employee: {
    id: string
    code: string
    name: string
    branchId: string
    department: string | null
    jobTitle: string
  }
  profile: PayProfile
  overtimeMinutes: number
  daysWithoutSalary: number
  /** What they got last month, to notice a large change. */
  netBefore: number | null
  /** They worked in this financial year already, but nobody entered what they earned and paid. */
  misses: boolean
  facts: PayFacts
}

type EmployeeRow = {
  id: string
  code: string
  name: string
  birthDate: IsoDate | null
  joinedOn: IsoDate
  lastDay: IsoDate | null
}
type Before = {
  id: string
  months: number
  income: number
  tax: number
  placeTax: number
  halfIncome: number
  halfMonths: number
  esiCovered: boolean
  netBefore: number | null
}

export async function monthRules(
  workspace: Workspace,
  month: string
): Promise<{ rules: MonthRules; overtimePercent: number }> {
  const settings = await findSettings(workspace)
  if (!settings)
    throw new AppError(
      "CONFLICT",
      "Fill in the payroll settings first, so that PF, ESI and tax are right."
    )
  const find = await rulesOn(workspace, endOfMonth(`${month}-01`))
  const need = <Rule>(isOn: boolean, rule: Rule | null, name: string): Rule | null => {
    if (!isOn) return null
    if (rule) return rule
    throw new AppError("CONFLICT", `There are no rates for ${name} in this month.`)
  }
  return {
    overtimePercent: settings.overtimePercent,
    rules: {
      pf: need(settings.pfOn, find("pf"), "PF"),
      esi: need(settings.esiOn, find("esi"), "ESI"),
      tax: need(settings.taxOn, find("tax"), "income tax"),
      pt: Object.fromEntries(
        settings.taxPlaces.map(({ branchId, place }) => [
          branchId,
          need(true, find("pt", place), `professional tax in ${place}`)!,
        ])
      ),
    },
  }
}

export async function loadPeople(
  workspace: Workspace,
  month: string,
  rules: MonthRules,
  overtimePercent: number
): Promise<PersonFacts[]> {
  const orgId = workspace.access.organisation.id
  const from = `${month}-01`
  const to = endOfMonth(from)
  const closing = await findClosing(workspace, month)
  if (!closing)
    throw new AppError(
      "CONFLICT",
      "Close the attendance of this month first. Pay depends on it."
    )
  const yearStart = startOfFinancialYear(from)
  const halfStart = startOfHalf(from)
  const year = financialYear(from)
  const { tx } = workspace

  const list = async <Row extends Record<string, unknown>>(
    query: ReturnType<typeof sql>
  ) => (await tx.execute<Row>(query)).rows
  const people = await list<EmployeeRow>(sql`
    select id, code, name, birth_date::text as "birthDate", joined_on::text as "joinedOn",
      last_day::text as "lastDay"
    from employees where org_id = ${orgId} and joined_on <= ${to}
      and (last_day is null or last_day >= ${from}) order by name, id`)
  const postings = group(
    await list<{
      id: string
      startsOn: IsoDate
      branchId: string
      department: string | null
      jobTitle: string
    }>(sql`
      select p.employee_id as id, p.starts_on::text as "startsOn", p.branch_id as "branchId",
        d.name as department, p.job_title as "jobTitle"
      from employee_postings p left join departments d on d.id = p.department_id
      where p.org_id = ${orgId} and p.starts_on <= ${to} order by p.starts_on`)
  )
  const salaries = group(
    await list<{ id: string; startsOn: IsoDate; lines: SalaryLine[] }>(sql`
      select employee_id as id, starts_on::text as "startsOn", lines from salaries
      where org_id = ${orgId} and status = 'approved' and starts_on <= ${to} order by starts_on`)
  )
  const parts = new Map(
    (
      await list<{ id: string; name: string; isWage: boolean }>(
        sql`select id, name, is_wage as "isWage" from pay_components where org_id = ${orgId}`
      )
    ).map((part) => [part.id, part])
  )
  const unpaid = new Map(
    // Without check-ins there are no days of attendance, but unpaid leave still counts.
    (
      await list<{ id: string; date: IsoDate; unpaid: number }>(sql`
        select employee_id as id, date::text as date, absent + unpaid_leave as unpaid
        from attendance_days where closing_id = ${closing.id} and absent + unpaid_leave > 0
        union all
        select l.employee_id, l.date::text, count(*)::int
        from leave_days l join leave_requests r on r.id = l.request_id
          join leave_types t on t.id = r.leave_type_id
        where l.org_id = ${orgId} and l.active and r.status = 'approved' and not t.paid
          and l.date between ${from} and ${to}
          and not exists (select 1 from attendance_days d where d.closing_id = ${closing.id}
            and d.employee_id = l.employee_id and d.date = l.date)
        group by l.employee_id, l.date`)
    ).map((day) => [`${day.id} ${day.date}`, day.unpaid])
  )
  const overtime = new Map(
    (
      await list<{ id: string; minutes: number }>(sql`
        select employee_id as id, sum(overtime_minutes)::int as minutes
        from attendance_days where closing_id = ${closing.id} group by employee_id`)
    ).map(({ id, minutes }) => [id, minutes])
  )
  const extras = group(
    await list<{ id: string; kind: ExtraKind; label: string; amount: string }>(sql`
      select employee_id as id, kind, label, amount from pay_extras
      where org_id = ${orgId} and month = ${month} and removed_at is null order by id`)
  )
  const loans = group(
    await list<{ id: string; loanId: string; left: string; monthly: string }>(sql`
      select employee_id as id, id as "loanId", amount - paid_back as left, monthly from staff_loans
      where org_id = ${orgId} and paid_back < amount and given_on <= ${to} order by given_on, id`)
  )
  const profiles = await loadProfiles(workspace)
  const declarations = new Map(
    (
      await list<{
        id: string
        regime: TaxRegime
        deductions: string
        income: string
        tax: string
      }>(sql`
        select employee_id as id, regime, deductions, earlier_income as income, earlier_tax as tax
        from tax_declarations where org_id = ${orgId} and year = ${year}`)
    ).map((entry) => [entry.id, entry])
  )
  const before = new Map(
    (
      await list<Before>(sql`
        select employee_id as id, count(*)::int as months,
          sum(taxable)::float8 as income, sum(income_tax)::float8 as tax,
          sum(professional_tax)::float8 as "placeTax",
          coalesce(sum(taxable) filter (where month >= ${halfStart.slice(0, 7)}), 0)::float8 as "halfIncome",
          (count(*) filter (where month >= ${halfStart.slice(0, 7)}))::int as "halfMonths",
          coalesce(bool_or(esi_wages > 0) filter (where month >= ${halfStart.slice(0, 7)}), false) as "esiCovered",
          (sum(net) filter (where month = ${addMonths(from, -1).slice(0, 7)}))::float8 as "netBefore"
        from payslips where org_id = ${orgId} and finished
          and month >= ${yearStart.slice(0, 7)} and month < ${month}
        group by employee_id`)
    ).map((entry) => [entry.id, entry])
  )

  const daysInMonth = daysBetween(from, to) + 1
  return people.map((person): PersonFacts => {
    const own = postings.get(person.id)!
    const posting = own.at(-1)!
    const first = person.joinedOn > from ? person.joinedOn : from
    const last = person.lastDay && person.lastDay < to ? person.lastDay : to
    const steps = (salaries.get(person.id) ?? []).map((salary) => ({
      startsOn: salary.startsOn,
      parts: salary.lines.map(({ componentId, amount }): SalaryPart => ({
        ...parts.get(componentId)!,
        amount,
      })),
    }))
    const days: PayDay[] = []
    for (let date = first; date <= last; date = addDays(date, 1))
      days.push({
        salary: steps.findLast((step) => step.startsOn <= date)?.parts ?? null,
        unpaid: unpaid.get(`${person.id} ${date}`) ?? 0,
        branchId: (own.findLast((entry) => entry.startsOn <= date) ?? own[0]).branchId,
      })

    const profile = profiles.get(person.id) ?? profileOrNew(undefined)
    const declared = declarations.get(person.id)
    const paid = before.get(person.id)
    const isLeaving = person.lastDay !== null && person.lastDay <= to
    const monthsAfter = isLeaving ? 0 : monthsUntil(from, person.lastDay)
    return {
      employee: {
        id: person.id,
        code: person.code,
        name: person.name,
        branchId: posting.branchId,
        department: posting.department,
        jobTitle: posting.jobTitle,
      },
      profile,
      overtimeMinutes: overtime.get(person.id) ?? 0,
      daysWithoutSalary: days.filter((day) => day.salary === null).length,
      netBefore: paid?.netBefore ?? null,
      misses: !paid && !declared && from > yearStart && person.joinedOn < from,
      facts: {
        days,
        daysInMonth,
        overtimeMinutes: overtime.get(person.id) ?? 0,
        overtimePercent,
        extras: (extras.get(person.id) ?? []).map(({ kind, label, amount }) => ({
          kind,
          label,
          amount: Number(amount),
        })),
        loans: (loans.get(person.id) ?? []).map((loan) => ({
          id: loan.loanId,
          left: Number(loan.left),
          monthly: Number(loan.monthly),
        })),
        isLeaving,
        person: {
          ...profile,
          age: ageOn(person.birthDate, to),
          esiCoveredBefore: paid?.esiCovered ?? false,
        },
        rules: { ...rules, pt: rules.pt[posting.branchId] ?? null },
        pt: {
          monthNumber: Number(month.slice(5)),
          grossBefore: paid?.halfIncome ?? 0,
          monthsBefore: paid?.halfMonths ?? 0,
          monthsWorked: monthsFrom(
            person.joinedOn > halfStart ? person.joinedOn : halfStart,
            from
          ),
          isLastMonth: isLeaving,
        },
        tax: {
          regime: declared?.regime ?? "new",
          hasPan: profile.pan !== null,
          age: ageOn(person.birthDate, addDays(addMonths(yearStart, 12), -1)),
          deductions: Number(declared?.deductions ?? 0),
          professionalTaxBefore: paid?.placeTax ?? 0,
          paidIncome: (paid?.income ?? 0) + Number(declared?.income ?? 0),
          paidTax: (paid?.tax ?? 0) + Number(declared?.tax ?? 0),
          monthsAfter,
          monthsLeft: Math.ceil(monthsAfter) + 1,
        },
      },
    }
  })
}

function group<Row extends { id: string }>(rows: Row[]): Map<string, Row[]> {
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const own = groups.get(row.id)
    if (own) own.push(row)
    else groups.set(row.id, [row])
  }
  return groups
}

async function loadProfiles({ tx, access }: Workspace): Promise<Map<string, PayProfile>> {
  const rows = await tx
    .select()
    .from(payProfiles)
    .where(eq(payProfiles.orgId, access.organisation.id))
  return new Map(rows.map((row) => [row.employeeId, row]))
}

/** April to September, and October to March. */
export function startOfHalf(month: IsoDate): IsoDate {
  const yearStart = startOfFinancialYear(month)
  const second = addMonths(yearStart, 6)
  return month >= second ? second : yearStart
}

const monthIndex = (date: IsoDate) =>
  Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7))
const monthsFrom = (first: IsoDate, month: IsoDate) =>
  monthIndex(month) - monthIndex(first) + 1

/** Months of pay after this one in the same financial year. A last month can be a part of one. */
export function monthsUntil(month: IsoDate, lastDay: IsoDate | null): number {
  const march = addDays(addMonths(startOfFinancialYear(month), 12), -1)
  if (!lastDay || lastDay >= march) return monthIndex(march) - monthIndex(month)
  const days = Number(endOfMonth(lastDay).slice(8))
  return monthIndex(lastDay) - monthIndex(month) - 1 + Number(lastDay.slice(8)) / days
}

export function ageOn(birthDate: IsoDate | null, date: IsoDate): number | null {
  if (!birthDate) return null
  const years = Number(date.slice(0, 4)) - Number(birthDate.slice(0, 4))
  return date.slice(5) < birthDate.slice(5) ? years - 1 : years
}
