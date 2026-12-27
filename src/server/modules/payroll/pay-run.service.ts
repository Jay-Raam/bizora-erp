import "server-only"
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm"
import { addMonths, endOfMonth, formatMonth, todayInIndia } from "@/shared/dates"
import { formatMoney, sum } from "@/shared/money"
import { formatLength } from "@/shared/people/clock"
import {
  branches,
  employees,
  payRuns,
  payslips,
  staffLoans,
  users,
} from "../../db/schema"
import { AppError, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import { requestApproval, withdrawRequest } from "../approvals/approvals.service"
import { registerApprovalSubject } from "../approvals/subjects"
import { recordHistory } from "../history/record"
import { checkBooksOpen, postEntry, systemAccounts } from "../ledger/ledger.service"
import type { BranchLine } from "../ledger/ledger.rules"
import { queueCompanyEmails } from "../mail/company-email"
import { loadPeople, monthRules, type PersonFacts } from "./pay-inputs"
import { lockPayroll, openPayrollForApprover } from "./open-pay"
import { workOutPayslip, type Payslip } from "./payslip.rules"
import { splitAmount } from "./rounding"

/**
 * One month of pay for the whole organisation:
 * draft (can be calculated again) -> approval -> finished (posted, and never changed again).
 */

const orgOf = (workspace: Workspace) => workspace.access.organisation.id
const conflict = (message: string) => new AppError("CONFLICT", message)
export type PayRun = typeof payRuns.$inferSelect
type NewPayslip = typeof payslips.$inferInsert

function record(workspace: Workspace, run: PayRun, action: string, extra: string[] = []) {
  return recordHistory(workspace, {
    action: `payroll.${action}`,
    entityType: "payroll",
    entityId: run.id,
    label: formatMonth(run.month),
    changes: extra.map((after) => ({ field: "Number", before: null, after })),
  })
}

export async function lockRun(workspace: Workspace, id: string): Promise<PayRun> {
  await lockPayroll(workspace)
  const [run] = await workspace.tx
    .select()
    .from(payRuns)
    .where(and(eq(payRuns.orgId, orgOf(workspace)), eq(payRuns.id, id)))
    .for("update")
  if (!run) throw notFound("The payroll")
  return run
}

// ---------- Calculating ----------

/** Works out every payslip of the month from what is known now. Writes nothing. */
async function calculate(workspace: Workspace, month: string) {
  const { rules, overtimePercent } = await monthRules(workspace, month)
  const people = await loadPeople(workspace, month, rules, overtimePercent)
  const paid = people.filter(
    (person) =>
      person.daysWithoutSalary < person.facts.days.length ||
      person.facts.extras.length > 0
  )
  const slips = paid.map((person) => {
    const slip = workOutPayslip(person.facts)
    return { person, slip, warnings: warningsFor(person, slip, overtimePercent) }
  })
  return {
    rules,
    slips,
    leftOut: people
      .filter((person) => !paid.includes(person))
      .map(({ employee: { id, name } }) => ({ id, name })),
    totals: {
      people: slips.length,
      gross: sum(slips.map(({ slip }) => slip.gross)),
      net: sum(slips.map(({ slip }) => slip.net)),
      cost: sum(slips.map(({ slip }) => slip.cost)),
    },
  }
}

/** From this change on, somebody should look before the money goes out. */
const LARGE_CHANGE = 0.25

function warningsFor(
  { profile, facts, overtimeMinutes, daysWithoutSalary, netBefore, misses }: PersonFacts,
  slip: Payslip,
  overtimePercent: number
): string[] {
  const { rules } = facts
  const loansLeft = sum(facts.loans.map((loan) => loan.left)) - slip.loans
  const taken = slip.gross - slip.net
  return [
    slip.net < 0 && "The deductions are more than the pay.",
    slip.net >= 0 &&
      taken * 2 > slip.gross &&
      "More than half of the pay is taken off. The law usually allows half at most.",
    daysWithoutSalary > 0 &&
      `There is no salary for ${daysWithoutSalary} ${daysWithoutSalary === 1 ? "day" : "days"} of this month.`,
    profile.accountNumber === null && "The bank account is missing.",
    slip.pfWages > 0 && profile.uan === "" && "The UAN for PF is missing.",
    slip.esiWages > 0 && profile.esiNumber === "" && "The ESI number is missing.",
    rules.tax !== null &&
      misses &&
      "Enter what was earned and taxed earlier in this financial year, or the income tax is too low.",
    rules.tax !== null &&
      slip.incomeTax > 0 &&
      profile.pan === null &&
      "There is no PAN, so the higher tax rate was used.",
    overtimeMinutes > 0 &&
      overtimePercent === 0 &&
      `${formatLength(overtimeMinutes)} of overtime are not paid.`,
    netBefore !== null &&
      netBefore > 0 &&
      Math.abs(slip.net - netBefore) / netBefore > LARGE_CHANGE &&
      `Last month it was ${formatMoney(netBefore)}.`,
    facts.isLeaving &&
      loansLeft > 0 &&
      `${formatMoney(loansLeft)} of a loan are still open after the last pay.`,
  ].filter((warning) => typeof warning === "string")
}

export async function startRun(workspace: Workspace, month: string): Promise<string> {
  const { tx, access } = workspace
  await lockPayroll(workspace)
  const [last] = await tx
    .select()
    .from(payRuns)
    .where(and(eq(payRuns.orgId, orgOf(workspace)), ne(payRuns.status, "discarded")))
    .orderBy(desc(payRuns.month))
    .limit(1)
  if (last && last.status !== "finished")
    throw conflict(`Finish the payroll of ${formatMonth(last.month)} first.`)
  if (last && month <= last.month)
    throw conflict(
      `The payroll of ${formatMonth(last.month)} is finished. Pay what is missing as arrears in a later month.`
    )
  const result = await calculate(workspace, month)
  if (result.slips.length === 0)
    throw conflict(
      "Nobody has a salary yet. Enter salaries on the pages of the employees."
    )
  const [run] = await tx
    .insert(payRuns)
    .values({
      orgId: orgOf(workspace),
      month,
      status: "draft",
      rules: result.rules,
      leftOut: result.leftOut,
      ...result.totals,
      createdBy: access.user.id,
    })
    .returning()
  await savePayslips(workspace, run, result.slips)
  await record(workspace, run, "calculated")
  return run.id
}

/** Throws the draft's payslips away and works them out again. */
export async function recalculate(workspace: Workspace, id: string) {
  const { tx } = workspace
  const run = await lockRun(workspace, id)
  if (run.status !== "draft") throw conflict("Only a draft can be calculated again.")
  const result = await calculate(workspace, run.month)
  await tx.delete(payslips).where(eq(payslips.runId, run.id))
  await tx
    .update(payRuns)
    .set({
      rules: result.rules,
      leftOut: result.leftOut,
      ...result.totals,
      version: run.version + 1,
    })
    .where(eq(payRuns.id, run.id))
  await savePayslips(workspace, run, result.slips)
  await record(workspace, run, "calculated")
}

const AT_ONCE = 500

async function savePayslips(
  { tx }: Workspace,
  run: PayRun,
  slips: Awaited<ReturnType<typeof calculate>>["slips"]
) {
  const rows = slips.map(({ person: { employee }, slip, warnings }): NewPayslip => {
    const { id: employeeId, ...facts } = employee
    return {
      ...slip,
      ...facts,
      warnings,
      employeeId,
      orgId: run.orgId,
      runId: run.id,
      month: run.month,
    }
  })
  for (let start = 0; start < rows.length; start += AT_ONCE)
    await tx.insert(payslips).values(rows.slice(start, start + AT_ONCE))
}

export async function discardRun(workspace: Workspace, id: string) {
  const { tx } = workspace
  const run = await lockRun(workspace, id)
  if (run.status !== "draft")
    throw conflict(
      run.status === "approval"
        ? "Take it back from approval first."
        : "A finished payroll stays. Correct it with arrears or a deduction next month."
    )
  await tx.delete(payslips).where(eq(payslips.runId, id))
  await tx.update(payRuns).set({ status: "discarded" }).where(eq(payRuns.id, id))
  await record(workspace, run, "discarded")
}

// ---------- Finishing ----------

/** Sends the payroll for approval, or finishes it at once when no rule covers it. */
export async function submitRun(
  workspace: Workspace,
  id: string
): Promise<PayRun["status"]> {
  const { tx } = workspace
  const run = await lockRun(workspace, id)
  if (run.status !== "draft") throw conflict("This payroll was already sent.")
  await checkUnchanged(workspace, run)
  const minus = await tx.$count(
    payslips,
    and(eq(payslips.runId, id), sql`${payslips.net} < 0`)
  )
  if (minus > 0)
    throw conflict(
      "For someone the deductions are more than the pay. Lower a deduction and calculate again."
    )
  checkBooksOpen(workspace, endOfMonth(`${run.month}-01`))
  const waits = await requestApproval(workspace, {
    kind: "payroll",
    subjectId: run.id,
    subjectVersion: run.version,
    branchId: null,
    title: `Payroll of ${formatMonth(run.month)}`,
    amount: run.net,
  })
  if (!waits) {
    await finish(workspace, run)
    return "finished"
  }
  await tx.update(payRuns).set({ status: "approval" }).where(eq(payRuns.id, id))
  return "approval"
}

/** Salaries, leave or loans may have changed since the draft was calculated. */
async function checkUnchanged(workspace: Workspace, run: PayRun) {
  const now = await calculate(workspace, run.month)
  const saved = await workspace.tx
    .select({
      employeeId: payslips.employeeId,
      net: payslips.net,
      gross: payslips.gross,
      cost: payslips.cost,
    })
    .from(payslips)
    .where(eq(payslips.runId, run.id))
  const key = (entry: { employeeId: string; net: number; gross: number; cost: number }) =>
    `${entry.employeeId} ${entry.net} ${entry.gross} ${entry.cost}`
  const before = new Set(saved.map(key))
  const isSame =
    now.slips.length === saved.length &&
    now.slips.every(({ person, slip }) =>
      before.has(key({ ...slip, employeeId: person.employee.id }))
    )
  if (!isSame)
    throw conflict(
      "Something changed since this was calculated. Calculate again and look once more."
    )
}

async function finish(workspace: Workspace, run: PayRun) {
  const { tx } = workspace
  const slips = await tx.select().from(payslips).where(eq(payslips.runId, run.id))
  const date = endOfMonth(`${run.month}-01`)
  checkBooksOpen(workspace, date)
  const entry = await postEntry(workspace, {
    branchId: await firstBranch(workspace),
    date,
    memo: `Salaries for ${formatMonth(run.month)}`,
    series: "SA",
    source: { type: "payroll", id: run.id },
    lines: entryLines(slips, await systemAccounts(workspace)),
  })
  await takeLoansBack(workspace, slips)
  await tx.update(payslips).set({ finished: true }).where(eq(payslips.runId, run.id))
  await tx
    .update(payRuns)
    .set({ status: "finished", finishedAt: new Date(), entryId: entry.id })
    .where(eq(payRuns.id, run.id))
  await record(workspace, run, "finished", [entry.number])
  await tellPeople(workspace, run)
}

type SavedPayslip = typeof payslips.$inferSelect

/**
 * The cost goes to the branches a person worked in, by days. What is owed to people and to the
 * government belongs to the branch they work in now.
 */
function entryLines(slips: SavedPayslip[], accounts: Map<string, string>): BranchLine[] {
  const totals = new Map<string, { account: string; branchId: string; amount: number }>()
  const add = (key: string, branchId: string, amount: number) => {
    if (amount === 0) return
    const account = accounts.get(key)
    if (!account) throw new Error(`The account "${key}" is missing`)
    const name = `${key} ${branchId}`
    const known = totals.get(name)
    if (known) known.amount += amount
    else totals.set(name, { account, branchId, amount })
  }
  for (const slip of slips) {
    const pay = slip.gross - slip.otherDeductions
    const contributions = slip.cost - pay
    const parts = slip.shares.map((share) => share.parts)
    const payShares = splitAmount(pay, parts)
    const contributionShares = splitAmount(contributions, parts)
    slip.shares.forEach(({ branchId }, index) => {
      add("salaries", branchId, payShares[index])
      add("employer_contributions", branchId, contributionShares[index])
    })
    const owed = (key: string, amount: number) => add(key, slip.branchId, -amount)
    owed("salaries_payable", slip.net)
    owed("pf_esi_payable", slip.pfEmployee + slip.esiEmployee + contributions)
    owed("professional_tax", slip.professionalTax)
    owed("tds_payable", slip.incomeTax)
    owed("staff_loans", slip.loans)
  }
  return [...totals.values()]
    .filter(({ amount }) => amount !== 0)
    .map(({ account, branchId, amount }) => ({
      accountId: account,
      branchId,
      note: "",
      debit: Math.max(amount, 0),
      credit: Math.max(-amount, 0),
    }))
}

/** The entry of the whole organisation stands in its first branch. */
export async function firstBranch({ tx, access }: Workspace): Promise<string> {
  const [branch] = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(
      and(eq(branches.orgId, access.organisation.id), sql`${branches.closedAt} is null`)
    )
    .orderBy(asc(branches.id))
    .limit(1)
  return branch.id
}

async function takeLoansBack({ tx }: Workspace, slips: SavedPayslip[]) {
  const taken = new Map<string, number>()
  for (const { loanId, amount } of slips.flatMap((slip) => slip.lines))
    if (loanId) taken.set(loanId, (taken.get(loanId) ?? 0) + amount)
  // In a fixed order, so that two transactions never wait for each other.
  for (const [id, amount] of [...taken].sort(([a], [b]) => a.localeCompare(b))) {
    const changed = await tx
      .update(staffLoans)
      .set({ paidBack: sql`${staffLoans.paidBack} + ${amount}` })
      .where(
        and(
          eq(staffLoans.id, id),
          sql`${staffLoans.paidBack} + ${amount} <= ${staffLoans.amount}`
        )
      )
      .returning({ id: staffLoans.id })
    if (changed.length === 0)
      throw conflict(
        "A loan was paid back in the meantime. Take the payroll back and calculate again."
      )
  }
}

async function tellPeople(workspace: Workspace, run: PayRun) {
  const { tx, access } = workspace
  const people = await tx
    .select({ email: users.email })
    .from(payslips)
    .innerJoin(employees, eq(employees.id, payslips.employeeId))
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(payslips.runId, run.id))
  await queueCompanyEmails(
    workspace,
    people.map(({ email }) => ({
      kind: "payslip" as const,
      to: email,
      organisation: access.organisation.name,
      month: formatMonth(run.month),
      path: `/o/${access.organisation.slug}/b/all/people/me`,
    }))
  )
}

export async function withdrawRun(workspace: Workspace, id: string) {
  // The request is locked before the payroll, in the same order as when it is decided.
  await withdrawRequest(workspace, "payroll", id)
  const run = await lockRun(workspace, id)
  await backToDraft(workspace, run)
  await record(workspace, run, "withdrawn")
}

const backToDraft = ({ tx }: Workspace, run: PayRun) =>
  tx.update(payRuns).set({ status: "draft" }).where(eq(payRuns.id, run.id))

registerApprovalSubject("payroll", {
  sensitive: true,
  onApproved: async (workspace, id, version) => {
    const everywhere = await openPayrollForApprover(workspace)
    const run = await lockRun(everywhere, id)
    if (run.status !== "approval" || run.version !== version)
      throw conflict("This payroll has changed since it was sent.")
    await finish(everywhere, run)
  },
  onStopped: async (workspace, id) => {
    const everywhere = await openPayrollForApprover(workspace)
    await backToDraft(everywhere, await lockRun(everywhere, id))
  },
  describe: async (workspace, id) => {
    const everywhere = await openPayrollForApprover(workspace)
    const run = await getRun(everywhere, id)
    return {
      summary: `${run.people} people`,
      path: `/people/payroll/${id}`,
      details: [
        { label: "To pay out", value: formatMoney(run.net) },
        { label: "Before deductions", value: formatMoney(run.gross) },
        { label: "Cost for the company", value: formatMoney(run.cost) },
        { label: "Payslips to look at", value: String(run.warned) },
        ...(run.leftOut.length > 0
          ? [
              {
                label: "Without a salary",
                value: run.leftOut.map((person) => person.name).join(", "),
              },
            ]
          : []),
      ],
    }
  },
})

// ---------- Reading ----------

export async function listRuns({ tx, access }: Workspace) {
  return tx
    .select()
    .from(payRuns)
    .where(
      and(eq(payRuns.orgId, access.organisation.id), ne(payRuns.status, "discarded"))
    )
    .orderBy(desc(payRuns.month))
    .limit(60)
}

/** A month whose attendance is closed and that has no payroll yet, or why there is none. */
export async function nextMonth(workspace: Workspace) {
  const { tx } = workspace
  const [last] = await listRuns(workspace)
  const { rows } = await tx.execute<{ month: string }>(sql`
    select month from attendance_months where org_id = ${orgOf(workspace)} and reopened_at is null
      and month > ${last?.month ?? ""} order by month limit 1`)
  const wanted = last
    ? addMonths(`${last.month}-01`, 1).slice(0, 7)
    : addMonths(todayInIndia(), -1).slice(0, 7)
  return { ready: rows[0]?.month ?? null, wanted }
}

export async function getRun(workspace: Workspace, id: string) {
  const { tx } = workspace
  const [run] = await tx
    .select()
    .from(payRuns)
    .where(and(eq(payRuns.orgId, orgOf(workspace)), eq(payRuns.id, id)))
  if (!run || run.status === "discarded") throw notFound("The payroll")
  const amount = (column: ReturnType<typeof sql>) =>
    sql<number>`coalesce(sum(${column}), 0)::float8`
  const [sums] = await tx
    .select({
      warned: sql<number>`(count(*) filter (where jsonb_array_length(${payslips.warnings}) > 0))::int`,
      pf: amount(
        sql`${payslips.pfEmployee} + ${payslips.pfEmployer} + ${payslips.pension} + ${payslips.insurance} + ${payslips.pfAdmin}`
      ),
      esi: amount(sql`${payslips.esiEmployee} + ${payslips.esiEmployer}`),
      professionalTax: amount(sql`${payslips.professionalTax}`),
      incomeTax: amount(sql`${payslips.incomeTax}`),
      unpaid: sql<number>`coalesce(sum(${payslips.net}) filter (where ${payslips.finished} and ${payslips.paymentId} is null), 0)::float8`,
    })
    .from(payslips)
    .where(eq(payslips.runId, id))
  return { ...run, ...sums }
}

export async function findPayslips({ tx }: Workspace, runId: string, ids?: string[]) {
  return tx
    .select()
    .from(payslips)
    .where(and(eq(payslips.runId, runId), ids ? inArray(payslips.id, ids) : undefined))
    .orderBy(payslips.name, payslips.id)
}
