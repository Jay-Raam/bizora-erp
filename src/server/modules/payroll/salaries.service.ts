import "server-only"
import { and, desc, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm"
import { financialYear, formatDate, formatMonth, todayInIndia } from "@/shared/dates"
import { sum } from "@/shared/money"
import { EXTRA_KINDS } from "@/shared/payroll/extras"
import type {
  DeclarationValues,
  ExtraValues,
  LoanValues,
  ProfileValues,
  SalaryValues,
} from "@/shared/payroll/payroll.schema"
import {
  auditLog,
  payComponents,
  payExtras,
  payProfiles,
  salaries,
  staffLoans,
  taxDeclarations,
} from "../../db/schema"
import { AppError, isUniqueViolation, notAllowed, notFound } from "../../errors"
import { decrypt, encrypt } from "../../security/crypto"
import type { Workspace } from "../access/workspace"
import { requestApproval, withdrawRequest } from "../approvals/approvals.service"
import { registerApprovalSubject } from "../approvals/subjects"
import { lockEmployee, recordPath, type Employee } from "../employees/employees.service"
import { recordHistory } from "../history/record"
import { postEntry, systemAccount } from "../ledger/ledger.service"
import { checkMoneyAccount } from "../payments/payments.service"
import { showPay, whilePayrollOpen } from "./open-pay"

/**
 * What payroll knows about one person. Every caller has opened the door in open-pay.ts first.
 * The history never holds an amount or a number, only that something was changed.
 */

const orgOf = (workspace: Workspace) => workspace.access.organisation.id
const labelOf = (employee: Employee) => `${employee.name} (${employee.code})`
const conflict = (message: string) => new AppError("CONFLICT", message)

function record(
  workspace: Workspace,
  employee: Employee,
  action: string,
  changes: { field: string; before: string | null; after: string | null }[] = []
) {
  return recordHistory(workspace, {
    action,
    entityType: "employee",
    entityId: employee.id,
    label: labelOf(employee),
    branchId: employee.branchId,
    changes,
  })
}

/** Nobody changes what they earn themselves, except an owner. */
async function lockForPay(workspace: Workspace, employeeId: string): Promise<Employee> {
  const employee = await lockEmployee(workspace, employeeId)
  const { access } = workspace
  if (!access.can("salary.edit", employee.branchId)) throw notAllowed()
  if (employee.userId === access.user.id && !access.isOwner)
    throw new AppError(
      "NOT_ALLOWED",
      "You cannot change your own pay. Ask a colleague who may change salaries."
    )
  return employee
}

// ---------- Reading ----------

export async function getPay(workspace: Workspace, employeeId: string) {
  const { tx, access } = workspace
  const employee = await lockEmployee(workspace, employeeId)
  if (!access.can("salary.view", employee.branchId)) throw notAllowed()
  await recordView(workspace, employee)
  const year = financialYear(todayInIndia())
  const [declaration] = await tx
    .select()
    .from(taxDeclarations)
    .where(
      and(eq(taxDeclarations.employeeId, employeeId), eq(taxDeclarations.year, year))
    )
  const names = new Map(
    (
      await tx
        .select({ id: payComponents.id, name: payComponents.name })
        .from(payComponents)
        .where(eq(payComponents.orgId, orgOf(workspace)))
    ).map(({ id, name }) => [id, name])
  )
  return {
    employeeId,
    profile: maskProfile(await findProfile(workspace, employeeId)),
    salaries: (
      await tx
        .select()
        .from(salaries)
        .where(and(eq(salaries.employeeId, employeeId), ne(salaries.status, "stopped")))
        .orderBy(desc(salaries.startsOn))
    ).map((salary) => ({
      ...salary,
      lines: salary.lines.map((line) => ({
        ...line,
        name: names.get(line.componentId) ?? "",
      })),
    })),
    declaration: declaration ?? {
      year,
      regime: "new" as const,
      deductions: 0,
      earlierIncome: 0,
      earlierTax: 0,
    },
    loans: await tx
      .select()
      .from(staffLoans)
      .where(eq(staffLoans.employeeId, employeeId))
      .orderBy(desc(staffLoans.givenOn)),
    extras: await tx
      .select()
      .from(payExtras)
      .where(and(eq(payExtras.employeeId, employeeId), isNull(payExtras.removedAt)))
      .orderBy(desc(payExtras.month), desc(payExtras.id))
      .limit(24),
  }
}

/** Looking at the pay of somebody else is noted once a day. */
export async function recordView(
  workspace: Workspace,
  employee: Pick<Employee, "id" | "name" | "code" | "branchId" | "userId">
) {
  const { tx, access } = workspace
  if (employee.userId === access.user.id) return
  const known = await tx.$count(
    auditLog,
    and(
      eq(auditLog.orgId, orgOf(workspace)),
      eq(auditLog.entityId, employee.id),
      eq(auditLog.actorId, access.user.id),
      eq(auditLog.action, "salary.viewed"),
      sql`${auditLog.at} >= ${`${todayInIndia()}T00:00:00+05:30`}::timestamptz`
    )
  )
  if (known > 0) return
  await recordHistory(workspace, {
    action: "salary.viewed",
    entityType: "employee",
    entityId: employee.id,
    label: `${employee.name} (${employee.code})`,
    branchId: employee.branchId,
  })
}

type Profile = typeof payProfiles.$inferSelect
const NEW_PROFILE = {
  pan: null,
  panEnd: "",
  accountNumber: null,
  accountEnd: "",
  ifsc: "",
  uan: "",
  esiNumber: "",
  pf: true,
  pfOnAll: false,
  pension: true,
  esi: true,
  professionalTax: true,
  disabled: false,
}
export type PayProfile = Omit<Profile, "employeeId" | "orgId">

export async function findProfile(
  { tx }: Workspace,
  employeeId: string
): Promise<PayProfile> {
  const [profile] = await tx
    .select()
    .from(payProfiles)
    .where(eq(payProfiles.employeeId, employeeId))
  return profile ?? NEW_PROFILE
}
export const profileOrNew = (profile: Profile | undefined): PayProfile =>
  profile ?? NEW_PROFILE

/** The full PAN and account number never leave the server, except in the bank and tax files. */
export function maskProfile(profile: PayProfile) {
  const { pan, accountNumber, ...rest } = profile
  return { ...rest, hasPan: pan !== null, hasAccount: accountNumber !== null }
}

const contextOf = (employeeId: string, what: "pan" | "account") =>
  `pay_profiles:${employeeId}:${what}`
export const readAccount = (employeeId: string, sealed: Buffer) =>
  decrypt(sealed, contextOf(employeeId, "account"))
export const readPan = (employeeId: string, sealed: Buffer) =>
  decrypt(sealed, contextOf(employeeId, "pan"))

// ---------- Salary ----------

export async function setSalary(
  workspace: Workspace,
  employeeId: string,
  values: SalaryValues
): Promise<{ id: string; status: "approval" | "approved" }> {
  const { tx, access } = workspace
  const employee = await lockForPay(workspace, employeeId)
  if (values.startsOn < employee.joinedOn)
    throw new AppError("INVALID", "This is before their first day.", "startsOn")
  if (employee.lastDay && values.startsOn > employee.lastDay)
    throw new AppError("INVALID", "This is after their last day.", "startsOn")
  const known = await tx.$count(
    payComponents,
    and(
      eq(payComponents.orgId, orgOf(workspace)),
      inArray(
        payComponents.id,
        values.lines.map((line) => line.componentId)
      )
    )
  )
  if (known !== values.lines.length) throw notFound("A part of the salary")

  const total = sum(values.lines.map((line) => line.amount))
  const [salary] = await savingSalary(() =>
    tx
      .insert(salaries)
      .values({
        ...values,
        total,
        orgId: orgOf(workspace),
        employeeId,
        status: "approval",
        createdBy: access.user.id,
      })
      .returning()
  )
  const waits = await requestApproval(workspace, {
    kind: "salary",
    subjectId: salary.id,
    subjectVersion: 1,
    branchId: employee.branchId,
    title: `Salary of ${employee.name}`,
    amount: total,
  })
  if (waits) return { id: salary.id, status: "approval" }
  await approve(workspace, employee, salary)
  return { id: salary.id, status: "approved" }
}

async function savingSalary<Result>(work: () => Promise<Result>): Promise<Result> {
  try {
    return await work()
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError(
      "CONFLICT",
      "There is already a salary from this day. Remove it first.",
      "startsOn"
    )
  }
}

type Salary = typeof salaries.$inferSelect

async function approve(workspace: Workspace, employee: Employee, salary: Salary) {
  await whilePayrollOpen(async () =>
    workspace.tx
      .update(salaries)
      .set({ status: "approved" })
      .where(eq(salaries.id, salary.id))
  )
  await record(workspace, employee, "salary.changed", [
    { field: "From", before: null, after: formatDate(salary.startsOn) },
  ])
}

async function lockSalary({ tx, access }: Workspace, id: string): Promise<Salary> {
  const [salary] = await tx
    .select()
    .from(salaries)
    .where(and(eq(salaries.orgId, access.organisation.id), eq(salaries.id, id)))
    .for("update")
  if (!salary) throw notFound("The salary")
  return salary
}

/** Takes a salary back: a request nobody has decided, or one that no payroll has used. */
export async function removeSalary(workspace: Workspace, id: string) {
  const [found] = await workspace.tx
    .select({ status: salaries.status })
    .from(salaries)
    .where(and(eq(salaries.orgId, orgOf(workspace)), eq(salaries.id, id)))
  if (!found) throw notFound("The salary")
  if (found.status === "approval") await withdrawRequest(workspace, "salary", id)
  const salary = await lockSalary(workspace, id)
  const employee = await lockForPay(workspace, salary.employeeId)
  if (salary.status === "stopped") throw conflict("This salary was already removed.")
  await whilePayrollOpen(async () =>
    workspace.tx.update(salaries).set({ status: "stopped" }).where(eq(salaries.id, id))
  )
  await record(workspace, employee, "salary.removed", [
    { field: "From", before: formatDate(salary.startsOn), after: null },
  ])
}

registerApprovalSubject("salary", {
  sensitive: true,
  onApproved: async (workspace, id) => {
    await showPay(workspace)
    const salary = await lockSalary(workspace, id)
    if (salary.status !== "approval") throw conflict("This salary is already decided.")
    await approve(workspace, await lockEmployee(workspace, salary.employeeId), salary)
  },
  onStopped: async (workspace, id) => {
    await showPay(workspace)
    await workspace.tx
      .update(salaries)
      .set({ status: "stopped" })
      .where(eq(salaries.id, id))
  },
  describe: async (workspace, id) => {
    await showPay(workspace)
    const salary = await lockSalary(workspace, id)
    const employee = await lockEmployee(workspace, salary.employeeId)
    const [before] = await workspace.tx
      .select({ total: salaries.total })
      .from(salaries)
      .where(
        and(
          eq(salaries.employeeId, employee.id),
          eq(salaries.status, "approved"),
          lt(salaries.startsOn, salary.startsOn)
        )
      )
      .orderBy(desc(salaries.startsOn))
      .limit(1)
    return {
      summary: salary.reason,
      path: recordPath(workspace, employee),
      details: [
        { label: "From", value: formatDate(salary.startsOn) },
        {
          label: "Salary in a month",
          value: moneyText(salary.total),
          before: before ? moneyText(before.total) : undefined,
        },
      ],
    }
  },
})

const moneyText = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    paise / 100
  )

// ---------- Bank, tax and insurance numbers ----------

export async function saveProfile(
  workspace: Workspace,
  employeeId: string,
  values: ProfileValues
) {
  const employee = await lockForPay(workspace, employeeId)
  const { pan, accountNumber, ...plain } = values
  const before = await findProfile(workspace, employeeId)
  const hasAccount = accountNumber !== null || before.accountNumber !== null
  if (hasAccount && plain.ifsc === "")
    throw new AppError("INVALID", "The bank needs the IFSC too.", "ifsc")
  const set = {
    ...plain,
    ...(pan && {
      pan: encrypt(pan, contextOf(employeeId, "pan")),
      panEnd: pan.slice(-4),
    }),
    ...(accountNumber && {
      accountNumber: encrypt(accountNumber, contextOf(employeeId, "account")),
      accountEnd: accountNumber.slice(-4),
    }),
  }
  await workspace.tx
    .insert(payProfiles)
    .values({ ...set, employeeId, orgId: orgOf(workspace) })
    .onConflictDoUpdate({ target: payProfiles.employeeId, set })
  const changed = [
    pan && "PAN",
    (accountNumber || plain.ifsc !== before.ifsc) && "Bank account",
    plain.uan !== before.uan && "UAN",
    plain.esiNumber !== before.esiNumber && "ESI number",
  ].filter((field) => typeof field === "string")
  const yesNo = (value: boolean) => (value ? "Yes" : "No")
  const switches = {
    pf: "PF",
    pfOnAll: "PF on all wages",
    pension: "Pension fund",
    esi: "ESI",
    professionalTax: "Professional tax",
    disabled: "Higher ESI limit",
  } as const
  const changes = [
    ...changed.map((field) => ({ field, before: null, after: "Changed" })),
    ...Object.entries(switches).flatMap(([key, field]) => {
      const name = key as keyof typeof switches
      return plain[name] === before[name]
        ? []
        : [{ field, before: yesNo(before[name]), after: yesNo(plain[name]) }]
    }),
  ]
  if (changes.length > 0) await record(workspace, employee, "payDetails.changed", changes)
}

export async function saveDeclaration(
  workspace: Workspace,
  employeeId: string,
  values: DeclarationValues
) {
  const employee = await lockForPay(workspace, employeeId)
  const year = financialYear(todayInIndia())
  await workspace.tx
    .insert(taxDeclarations)
    .values({ ...values, employeeId, year, orgId: orgOf(workspace) })
    .onConflictDoUpdate({
      target: [taxDeclarations.employeeId, taxDeclarations.year],
      set: values,
    })
  await record(workspace, employee, "taxDetails.changed", [
    { field: "Year", before: null, after: year },
    {
      field: "Rules",
      before: null,
      after: values.regime === "new" ? "New" : "Old",
    },
  ])
}

// ---------- One month only ----------

export async function addExtra(
  workspace: Workspace,
  values: ExtraValues
): Promise<string> {
  const employee = await lockForPay(workspace, values.employeeId)
  const last = employee.lastDay?.slice(0, 7)
  if (values.month < employee.joinedOn.slice(0, 7) || (last && values.month > last))
    throw new AppError("INVALID", "They do not work here in this month.", "month")
  const [extra] = await whilePayrollOpen(async () =>
    workspace.tx
      .insert(payExtras)
      .values({
        ...values,
        orgId: orgOf(workspace),
        createdBy: workspace.access.user.id,
      })
      .returning()
  )
  await recordExtra(workspace, employee, extra, "payExtra.added")
  return extra.id
}

export async function removeExtra(workspace: Workspace, id: string) {
  const [extra] = await workspace.tx
    .select()
    .from(payExtras)
    .where(
      and(
        eq(payExtras.orgId, orgOf(workspace)),
        eq(payExtras.id, id),
        isNull(payExtras.removedAt)
      )
    )
    .for("update")
  if (!extra) throw notFound("This entry")
  const employee = await lockForPay(workspace, extra.employeeId)
  await whilePayrollOpen(async () =>
    workspace.tx
      .update(payExtras)
      .set({ removedAt: new Date() })
      .where(eq(payExtras.id, id))
  )
  await recordExtra(workspace, employee, extra, "payExtra.removed")
}

const recordExtra = (
  workspace: Workspace,
  employee: Employee,
  extra: typeof payExtras.$inferSelect,
  action: string
) =>
  record(workspace, employee, action, [
    { field: "What", before: null, after: EXTRA_KINDS[extra.kind].label },
    { field: "Month", before: null, after: formatMonth(extra.month) },
  ])

// ---------- Loans ----------

/** Money lent to someone. It comes back from the pay of the following months. */
export async function giveLoan(
  workspace: Workspace,
  values: LoanValues
): Promise<string> {
  const { tx, access } = workspace
  const { accountId, ...loan } = values
  const employee = await lockForPay(workspace, loan.employeeId)
  if (loan.givenOn > todayInIndia())
    throw new AppError("INVALID", "Enter a loan on the day it is given.", "givenOn")
  await checkMoneyAccount(workspace, accountId)
  const [saved] = await whilePayrollOpen(async () =>
    tx
      .insert(staffLoans)
      .values({ ...loan, orgId: orgOf(workspace), createdBy: access.user.id })
      .returning()
  )
  const entry = await postEntry(workspace, {
    branchId: employee.branchId,
    date: loan.givenOn,
    memo: `Loan to ${employee.name}`,
    series: "SL",
    source: { type: "staff_loan", id: saved.id },
    lines: [
      line(await systemAccount(workspace, "staff_loans"), loan.amount, "debit"),
      line(accountId, loan.amount, "credit"),
    ],
  })
  await tx
    .update(staffLoans)
    .set({ entryId: entry.id })
    .where(eq(staffLoans.id, saved.id))
  await record(workspace, employee, "loan.given", [
    { field: "Number", before: null, after: entry.number },
  ])
  return saved.id
}

/** The rest of a loan comes back in one go, not from the pay. */
export async function receiveLoan(
  workspace: Workspace,
  id: string,
  { date, accountId }: { date: string; accountId: string }
) {
  const { tx } = workspace
  const [loan] = await tx
    .select()
    .from(staffLoans)
    .where(and(eq(staffLoans.orgId, orgOf(workspace)), eq(staffLoans.id, id)))
    .for("update")
  if (!loan) throw notFound("The loan")
  const employee = await lockForPay(workspace, loan.employeeId)
  const left = loan.amount - loan.paidBack
  if (left === 0) throw conflict("This loan is already paid back.")
  if (date < loan.givenOn || date > todayInIndia())
    throw new AppError("INVALID", "Use a day since it was given, until today.", "date")
  await checkMoneyAccount(workspace, accountId)
  const entry = await postEntry(workspace, {
    branchId: employee.branchId,
    date,
    memo: `Loan paid back by ${employee.name}`,
    series: "SL",
    source: { type: "staff_loan.received", id: loan.id },
    lines: [
      line(accountId, left, "debit"),
      line(await systemAccount(workspace, "staff_loans"), left, "credit"),
    ],
  })
  await tx.update(staffLoans).set({ paidBack: loan.amount }).where(eq(staffLoans.id, id))
  await record(workspace, employee, "loan.received", [
    { field: "Number", before: null, after: entry.number },
  ])
}

const line = (accountId: string, amount: number, side: "debit" | "credit") => ({
  accountId,
  note: "",
  debit: 0,
  credit: 0,
  [side]: amount,
})
