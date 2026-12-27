import "server-only"
import { and, eq, gt, inArray, isNull } from "drizzle-orm"
import { formatDate, formatMonth, todayInIndia } from "@/shared/dates"
import { formatMoney, sum } from "@/shared/money"
import type { SalaryPaymentValues } from "@/shared/payroll/payroll.schema"
import {
  accounts,
  employees,
  payProfiles,
  payslips,
  salaryPayments,
  type payRuns,
} from "../../db/schema"
import { AppError } from "../../errors"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"
import { checkBooksOpen, postEntry, systemAccount } from "../ledger/ledger.service"
import { checkMoneyAccount } from "../payments/payments.service"
import { bankFile, esiFile, pfFile } from "./pay-files"
import { firstBranch, lockRun } from "./pay-run.service"
import { readAccount } from "./salaries.service"

/** After a payroll is finished: recording the payment, and files for the bank and the portals. */

type PayRun = typeof payRuns.$inferSelect
const conflict = (message: string) => new AppError("CONFLICT", message)

async function lockFinished(workspace: Workspace, id: string): Promise<PayRun> {
  const run = await lockRun(workspace, id)
  if (run.status !== "finished") throw conflict("Finish this payroll first.")
  return run
}

/** Records that money has left the bank. The app never moves money itself. */
export async function recordSalaryPayment(
  workspace: Workspace,
  runId: string,
  values: SalaryPaymentValues
): Promise<string> {
  const { tx, access } = workspace
  const run = await lockFinished(workspace, runId)
  checkBooksOpen(workspace, values.date)
  if (values.date > todayInIndia() || values.date < `${run.month}-01`)
    throw new AppError(
      "INVALID",
      `Use a day since the beginning of ${formatMonth(run.month)}, until today.`,
      "date"
    )
  await checkMoneyAccount(workspace, values.accountId)
  const ids = [...new Set(values.payslipIds)]
  const slips = await tx
    .select()
    .from(payslips)
    .where(
      and(
        eq(payslips.runId, runId),
        inArray(payslips.id, ids),
        isNull(payslips.paymentId),
        gt(payslips.net, 0)
      )
    )
    .for("update")
  if (slips.length !== ids.length)
    throw conflict("Some of these salaries were already paid. Look again.")

  const amount = sum(slips.map((slip) => slip.net))
  const [payment] = await tx
    .insert(salaryPayments)
    .values({
      orgId: access.organisation.id,
      runId,
      date: values.date,
      accountId: values.accountId,
      amount,
      people: slips.length,
      createdBy: access.user.id,
    })
    .returning()
  const owed = new Map<string, number>()
  for (const slip of slips)
    owed.set(slip.branchId, (owed.get(slip.branchId) ?? 0) + slip.net)
  const payable = await systemAccount(workspace, "salaries_payable")
  const home = await firstBranch(workspace)
  const entry = await postEntry(workspace, {
    branchId: home,
    date: values.date,
    memo: `Salaries paid for ${formatMonth(run.month)}`,
    series: "SP",
    source: { type: "salary_payment", id: payment.id },
    lines: [
      ...[...owed].map(([branchId, part]) => ({
        accountId: payable,
        branchId,
        note: "",
        debit: part,
        credit: 0,
      })),
      {
        accountId: values.accountId,
        branchId: home,
        note: "",
        debit: 0,
        credit: amount,
      },
    ],
  })
  await tx
    .update(salaryPayments)
    .set({ entryId: entry.id })
    .where(eq(salaryPayments.id, payment.id))
  await tx
    .update(payslips)
    .set({ paymentId: payment.id })
    .where(inArray(payslips.id, ids))
  await recordHistory(workspace, {
    action: "payroll.paid",
    entityType: "payroll",
    entityId: runId,
    label: formatMonth(run.month),
    changes: [
      { field: "Number", before: null, after: entry.number },
      { field: "Amount", before: null, after: formatMoney(amount) },
      { field: "People", before: null, after: String(slips.length) },
      { field: "Paid on", before: null, after: formatDate(values.date) },
    ],
  })
  return payment.id
}

export async function listSalaryPayments({ tx }: Workspace, runId: string) {
  return tx
    .select({
      id: salaryPayments.id,
      date: salaryPayments.date,
      amount: salaryPayments.amount,
      people: salaryPayments.people,
      account: accounts.name,
    })
    .from(salaryPayments)
    .innerJoin(accounts, eq(accounts.id, salaryPayments.accountId))
    .where(eq(salaryPayments.runId, runId))
    .orderBy(salaryPayments.date, salaryPayments.id)
}

export const PAY_FILES = ["bank", "pf", "esi"] as const
export type PayFileKind = (typeof PAY_FILES)[number]
const FILE_LABELS = { bank: "Bank file", pf: "PF file", esi: "ESI file" }

/** The only place where whole account numbers leave the database. Every time is in history. */
export async function makePayFile(
  workspace: Workspace,
  runId: string,
  kind: PayFileKind
) {
  const { tx } = workspace
  const run = await lockFinished(workspace, runId)
  const rows = await tx
    .select({ slip: payslips, profile: payProfiles, lastDay: employees.lastDay })
    .from(payslips)
    .innerJoin(employees, eq(employees.id, payslips.employeeId))
    .leftJoin(payProfiles, eq(payProfiles.employeeId, payslips.employeeId))
    .where(eq(payslips.runId, runId))
    .orderBy(payslips.name, payslips.id)
  const wanted = rows.filter(({ slip }) =>
    kind === "bank"
      ? slip.net > 0 && slip.paymentId === null
      : kind === "pf"
        ? slip.pfWages > 0
        : slip.esiEmployer > 0
  )
  const isComplete = ({ profile }: (typeof rows)[number]) =>
    kind === "bank"
      ? Boolean(profile?.accountNumber)
      : kind === "pf"
        ? Boolean(profile?.uan)
        : Boolean(profile?.esiNumber)
  const complete = wanted.filter(isComplete)
  const month = formatMonth(run.month)
  const limit = run.rules.pf?.limit ?? 0

  const content = {
    bank: () =>
      bankFile(
        complete.map(({ slip, profile }) => ({
          name: slip.name,
          accountNumber: readAccount(slip.employeeId, profile!.accountNumber!),
          ifsc: profile!.ifsc,
          net: slip.net,
          reference: `Salary ${month} ${slip.code}`,
        }))
      ),
    pf: () =>
      pfFile(
        complete.map(({ slip, profile }) => ({
          ...slip,
          uan: profile!.uan,
          insuranceWages: Math.min(slip.pfWages, limit),
        }))
      ),
    esi: () =>
      esiFile(
        complete.map(({ slip, profile, lastDay }) => ({
          ...slip,
          esiNumber: profile!.esiNumber,
          paidHalves: slip.employedHalves - slip.unpaidHalves,
          lastDay: lastDay?.startsWith(run.month) ? lastDay : null,
        }))
      ),
  }[kind]()
  await recordHistory(workspace, {
    action: "payroll.file",
    entityType: "payroll",
    entityId: run.id,
    label: `${FILE_LABELS[kind]}, ${month}`,
    changes: [{ field: "People", before: null, after: String(complete.length) }],
  })
  return {
    name: `${FILE_LABELS[kind]} ${run.month}.${kind === "pf" ? "txt" : "csv"}`,
    content,
    people: complete.length,
    missing: wanted.filter((entry) => !isComplete(entry)).map(({ slip }) => slip.name),
  }
}
