import "server-only"
import { sql } from "drizzle-orm"
import { addMonths, startOfMonth, todayInIndia, type IsoDate } from "@/shared/dates"
import { EMPLOYEE_STATUS, employeeStatus } from "@/shared/people/status"
import { AppError } from "../../errors"
import type { Workspace } from "../access/workspace"
import { loadMonth } from "../attendance/attendance.service"
import { balancesOf } from "../leave/balances.service"
import { column, listReport, row, select, type RunReport } from "./figures"

const link = (id: string) => `/people/employees/${id}`

type Person = {
  id: string
  code: string
  name: string
  branch: string
  department: string | null
  jobTitle: string
  joinedOn: IsoDate
  confirmedOn: IsoDate | null
  resignedOn: IsoDate | null
  lastDay: IsoDate | null
}

/** People who worked here on at least one of these days, with their latest job. */
function selectPeople(workspace: Workspace, from: IsoDate, to: IsoDate) {
  return select<Person>(
    workspace,
    sql`select e.id, e.code, e.name, b.name as branch, p.department, p.job_title as "jobTitle",
          e.joined_on::text as "joinedOn", e.confirmed_on::text as "confirmedOn",
          e.resigned_on::text as "resignedOn", e.last_day::text as "lastDay"
        from employees e join branches b on b.id = e.branch_id
        cross join lateral (
          select d.name as department, p.job_title from employee_postings p
          left join departments d on d.id = p.department_id
          where p.employee_id = e.id order by p.starts_on desc limit 1) p
        where e.org_id = ${workspace.access.organisation.id} and e.joined_on <= ${to}
          and (e.last_day is null or e.last_day >= ${from})
        order by b.name, e.name, e.id`,
    []
  )
}

export const headcount: RunReport = async (workspace) => {
  const today = todayInIndia()
  const people = await selectPeople(workspace, today, today)
  const groups = new Map<
    string,
    { branch: string; department: string; people: Person[] }
  >()
  for (const person of people) {
    const department = person.department ?? "No department"
    const key = `${person.branch}|${department}`
    const group = groups.get(key) ?? { branch: person.branch, department, people: [] }
    group.people.push(person)
    groups.set(key, group)
  }
  const count = (list: Person[], status: keyof typeof EMPLOYEE_STATUS) =>
    list.filter((person) => employeeStatus(person, today) === status).length
  return listReport(
    "Headcount",
    [
      column("Branch"),
      column("Department"),
      column("People", "count"),
      column("In probation", "count"),
      column("On notice", "count"),
    ],
    [...groups.values()]
      .sort(
        (a, b) =>
          a.branch.localeCompare(b.branch) || a.department.localeCompare(b.department)
      )
      .map(({ branch, department, people: list }) =>
        row([
          branch,
          department,
          list.length,
          count(list, "probation"),
          count(list, "notice"),
        ])
      ),
    [2, 3, 4]
  )
}

export const joinersAndLeavers: RunReport = async (workspace, { period }) => {
  const inside = (date: IsoDate | null) =>
    date !== null && date >= period.from && date <= period.to
  const people = await selectPeople(workspace, period.from, period.to)
  const columns = [
    column("Name"),
    column("Code"),
    column("Branch"),
    column("Job title"),
    column("Day", "date"),
  ]
  const table = (title: string, dateOf: (person: Person) => IsoDate | null) => ({
    title,
    columns,
    rows: people
      .filter((person) => inside(dateOf(person)))
      .sort((a, b) => dateOf(a)!.localeCompare(dateOf(b)!))
      .map((person) =>
        row(
          [person.name, person.code, person.branch, person.jobTitle, dateOf(person)],
          link(person.id)
        )
      ),
  })
  return {
    tables: [
      table("Joined", (person) => person.joinedOn),
      table("Left", (person) => person.lastDay),
    ],
    notes: ["The day of someone who leaves is their last working day."],
  }
}

/** So many months at most, because every day of every person is worked out. */
const MOST_MONTHS = 12

export const attendanceSummary: RunReport = async (workspace, { period }) => {
  if (startOfMonth(period.to) >= addMonths(startOfMonth(period.from), MOST_MONTHS))
    throw new AppError("INVALID", `Choose ${MOST_MONTHS} months at most.`, "to")
  const people = await selectPeople(workspace, period.from, period.to)
  const today = todayInIndia()
  const sums = new Map(
    people.map(({ id }) => [
      id,
      { present: 0, paid: 0, unpaid: 0, absent: 0, late: 0, worked: 0, overtime: 0 },
    ])
  )
  const last = period.to < today ? period.to : today
  let month = startOfMonth(period.from)
  while (month <= last) {
    const months = await loadMonth(workspace, people, month.slice(0, 7))
    for (const [id, { days }] of months) {
      const sum = sums.get(id)!
      for (const day of days) {
        if (day.date < period.from || day.date > last || day.state === "open") continue
        sum.present += day.present
        sum.paid += day.paidLeave
        sum.unpaid += day.unpaidLeave
        sum.absent += day.absent
        sum.late += day.lateMinutes > 0 ? 1 : 0
        sum.worked += day.workedMinutes
        sum.overtime += day.overtimeMinutes
      }
    }
    month = addMonths(month, 1)
  }
  // Half days are 500 thousandths, and hours are rounded to two decimals.
  const days = (halves: number) => halves * 500
  const hours = (minutes: number) => Math.round((minutes * 100) / 60) * 10
  return listReport(
    "Attendance and overtime",
    [
      column("Name"),
      column("Code"),
      column("Branch"),
      column("Present", "quantity"),
      column("Paid leave", "quantity"),
      column("Unpaid leave", "quantity"),
      column("Absent", "quantity"),
      column("Days late", "count"),
      column("Hours worked", "quantity"),
      column("Overtime hours", "quantity"),
    ],
    people.map(({ id, name, code, branch }) => {
      const sum = sums.get(id)!
      return row(
        [
          name,
          code,
          branch,
          days(sum.present),
          days(sum.paid),
          days(sum.unpaid),
          days(sum.absent),
          sum.late,
          hours(sum.worked),
          hours(sum.overtime),
        ],
        link(id)
      )
    }),
    [3, 4, 5, 6, 7, 8, 9],
    ["Days are counted until yesterday, or until today once the shift is over."]
  )
}

export const leaveBalances: RunReport = async (workspace) => {
  const today = todayInIndia()
  const people = await selectPeople(workspace, today, today)
  const balances = await balancesOf(
    workspace,
    people.map(({ id }) => id),
    Number(today.slice(0, 4))
  )
  const halves = (count: number) => count * 500
  return {
    tables: [
      {
        title: "Leave balances",
        columns: [
          column("Name"),
          column("Code"),
          column("Kind of leave"),
          column("Got", "quantity"),
          column("Taken", "quantity"),
          column("Left", "quantity"),
        ],
        rows: people.flatMap(({ id, name, code }) =>
          balances
            .get(id)!
            .filter((balance) => balance.paid || balance.taken > 0)
            .map((balance) =>
              row(
                [
                  name,
                  code,
                  balance.name,
                  balance.paid ? halves(balance.given) : null,
                  halves(balance.taken),
                  balance.paid ? halves(balance.left) : null,
                ],
                link(id)
              )
            )
        ),
      },
    ],
    notes: ["All in days. Leave that waits for approval already counts as taken."],
  }
}
