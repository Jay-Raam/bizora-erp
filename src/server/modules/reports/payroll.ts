import "server-only"
import { sql, type SQL } from "drizzle-orm"
import { formatMonth, type Period } from "@/shared/dates"
import type { Workspace } from "../access/workspace"
import { openPay } from "../payroll/open-pay"
import { column, listReport, money, row, select, type RunReport } from "./figures"

const MONEY = [
  "gross",
  "taxable",
  "net",
  "cost",
  "pfWages",
  "pensionWages",
  "pfEmployee",
  "pfEmployer",
  "pension",
  "insurance",
  "pfAdmin",
  "esiWages",
  "esiEmployee",
  "esiEmployer",
  "professionalTax",
  "incomeTax",
  "loans",
  "otherDeductions",
] as const
type Slip = Record<(typeof MONEY)[number], number> & {
  id: string
  month: string
  name: string
  code: string
  branch: string
  department: string | null
  uan: string | null
  esiNumber: string | null
  panEnd: string | null
}

/** Finished payslips of every month the period touches, in branches where salaries may be seen. */
async function finishedPayslips(
  workspace: Workspace,
  { from, to }: Period,
  only: SQL = sql`true`
) {
  const opened = await openPay(workspace, "payReport.view")
  return select<Slip>(
    opened,
    sql`select p.id, p.month, p.name, p.code, b.name as branch, p.department,
        f.uan, f.esi_number as "esiNumber", f.pan_end as "panEnd",
        p.gross, p.taxable, p.net, p.cost, p.pf_wages as "pfWages", p.pension_wages as "pensionWages",
        p.pf_employee as "pfEmployee", p.pf_employer as "pfEmployer", p.pension, p.insurance,
        p.pf_admin as "pfAdmin", p.esi_wages as "esiWages", p.esi_employee as "esiEmployee",
        p.esi_employer as "esiEmployer", p.professional_tax as "professionalTax",
        p.income_tax as "incomeTax", p.loans, p.other_deductions as "otherDeductions"
      from payslips p join branches b on b.id = p.branch_id
      left join pay_profiles f on f.employee_id = p.employee_id
      where p.org_id = ${opened.access.organisation.id} and p.finished
        and p.month between ${from.slice(0, 7)} and ${to.slice(0, 7)} and ${only}
      order by p.month, p.name, p.id`,
    MONEY
  )
}

const WHOLE_MONTHS = "Whole months are counted, and only payrolls that are finished."
const link = (slip: Slip) => `/people/payslips/${slip.id}`
const person = [column("Month"), column("Name"), column("Code")]
const personCells = (slip: Slip) => [formatMonth(slip.month), slip.name, slip.code]

export const payrollRegister: RunReport = async (workspace, { period }) =>
  listReport(
    "Payroll register",
    [
      ...person,
      column("Branch"),
      money("Earned"),
      money("PF"),
      money("ESI"),
      money("Professional tax"),
      money("Income tax"),
      money("Loans"),
      money("Other"),
      money("To pay out"),
      money("Cost"),
    ],
    (await finishedPayslips(workspace, period)).map((slip) =>
      row(
        [
          ...personCells(slip),
          slip.branch,
          slip.gross,
          slip.pfEmployee,
          slip.esiEmployee,
          slip.professionalTax,
          slip.incomeTax,
          slip.loans,
          slip.otherDeductions,
          slip.net,
          slip.cost,
        ],
        link(slip)
      )
    ),
    [4, 5, 6, 7, 8, 9, 10, 11, 12],
    [WHOLE_MONTHS]
  )

export const pfReport: RunReport = async (workspace, { period }) =>
  listReport(
    "Provident fund",
    [
      ...person,
      column("UAN"),
      money("PF wages"),
      money("Employee"),
      money("Employer, PF"),
      money("Employer, pension"),
      money("Insurance"),
      money("Charges"),
      money("Together"),
    ],
    (await finishedPayslips(workspace, period, sql`p.pf_wages > 0`)).map((slip) =>
      row(
        [
          ...personCells(slip),
          slip.uan || "Missing",
          slip.pfWages,
          slip.pfEmployee,
          slip.pfEmployer,
          slip.pension,
          slip.insurance,
          slip.pfAdmin,
          slip.pfEmployee +
            slip.pfEmployer +
            slip.pension +
            slip.insurance +
            slip.pfAdmin,
        ],
        link(slip)
      )
    ),
    [4, 5, 6, 7, 8, 9, 10],
    [WHOLE_MONTHS]
  )

export const esiReport: RunReport = async (workspace, { period }) =>
  listReport(
    "State insurance",
    [
      ...person,
      column("ESI number"),
      money("ESI wages"),
      money("Employee"),
      money("Employer"),
      money("Together"),
    ],
    (await finishedPayslips(workspace, period, sql`p.esi_employer > 0`)).map((slip) =>
      row(
        [
          ...personCells(slip),
          slip.esiNumber || "Missing",
          slip.esiWages,
          slip.esiEmployee,
          slip.esiEmployer,
          slip.esiEmployee + slip.esiEmployer,
        ],
        link(slip)
      )
    ),
    [4, 5, 6, 7],
    [WHOLE_MONTHS]
  )

export const professionalTaxReport: RunReport = async (workspace, { period }) =>
  listReport(
    "Professional tax",
    [...person, column("Branch"), money("Earned"), money("Professional tax")],
    (await finishedPayslips(workspace, period, sql`p.professional_tax > 0`)).map((slip) =>
      row(
        [...personCells(slip), slip.branch, slip.gross, slip.professionalTax],
        link(slip)
      )
    ),
    [4, 5],
    [WHOLE_MONTHS]
  )

export const salaryTaxReport: RunReport = async (workspace, { period }) =>
  listReport(
    "Income tax on salaries",
    [...person, column("PAN ends with"), money("Taxable pay"), money("Tax taken off")],
    (await finishedPayslips(workspace, period)).map((slip) =>
      row(
        [...personCells(slip), slip.panEnd || "Missing", slip.taxable, slip.incomeTax],
        link(slip)
      )
    ),
    [4, 5],
    [WHOLE_MONTHS]
  )

/** By the branch and department at the end of each month. The ledger splits by days instead. */
export const payrollCost: RunReport = async (workspace, { period }) => {
  const groups = new Map<
    string,
    { branch: string; department: string; people: Set<string>; slips: Slip[] }
  >()
  for (const slip of await finishedPayslips(workspace, period)) {
    const department = slip.department ?? "No department"
    const key = `${slip.branch}|${department}`
    const group = groups.get(key) ?? {
      branch: slip.branch,
      department,
      people: new Set<string>(),
      slips: [],
    }
    group.people.add(slip.code)
    group.slips.push(slip)
    groups.set(key, group)
  }
  const add = (slips: Slip[], amount: (slip: Slip) => number) =>
    slips.reduce((sum, slip) => sum + amount(slip), 0)
  return listReport(
    "Payroll cost",
    [
      column("Branch"),
      column("Department"),
      column("People", "count"),
      money("Pay"),
      money("Employer's PF and ESI"),
      money("Cost"),
    ],
    [...groups.values()]
      .sort(
        (a, b) =>
          a.branch.localeCompare(b.branch) || a.department.localeCompare(b.department)
      )
      .map(({ branch, department, people, slips }) => {
        const cost = add(slips, (slip) => slip.cost)
        const pay = add(slips, (slip) => slip.gross - slip.otherDeductions)
        return row([branch, department, people.size, pay, cost - pay, cost])
      }),
    [2, 3, 4, 5],
    [WHOLE_MONTHS, "Someone who changed branch is counted where they were at the end."]
  )
}

/** One line for each person over the whole period, such as a financial year. */
export const salaryYearReport: RunReport = async (workspace, { period }) => {
  const people = new Map<string, Slip[]>()
  for (const slip of await finishedPayslips(workspace, period))
    people.set(slip.code, [...(people.get(slip.code) ?? []), slip])
  const add = (slips: Slip[], key: (typeof MONEY)[number]) =>
    slips.reduce((sum, slip) => sum + slip[key], 0)
  return listReport(
    "Salary and tax of the year",
    [
      column("Name"),
      column("Code"),
      column("PAN ends with"),
      column("Months", "count"),
      money("Earned"),
      money("PF"),
      money("Professional tax"),
      money("Taxable pay"),
      money("Tax taken off"),
    ],
    [...people.values()]
      .sort((a, b) => a[0].name.localeCompare(b[0].name))
      .map((slips) =>
        row([
          slips[0].name,
          slips[0].code,
          slips.at(-1)!.panEnd || "Missing",
          slips.length,
          add(slips, "gross"),
          add(slips, "pfEmployee"),
          add(slips, "professionalTax"),
          add(slips, "taxable"),
          add(slips, "incomeTax"),
        ])
      ),
    [3, 4, 5, 6, 7, 8],
    [
      WHOLE_MONTHS,
      "These are the figures of the books of pay. The official tax certificate (Form 16 or 130) is downloaded from the government's TRACES site.",
    ]
  )
}
