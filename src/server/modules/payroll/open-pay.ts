import "server-only"
import { sql } from "drizzle-orm"
import type { Permission } from "@/shared/permissions"
import { databaseCode, AppError } from "../../errors"
import { narrowTo, type Workspace } from "../access/workspace"

/** PostgreSQL refuses changes to a month whose payroll is in approval or finished. */
const PAYROLL_LOCKED = "KL009"

/**
 * The door to salaries. It checks the right, keeps to the branches where it holds, and only then
 * lets PostgreSQL show salary rows in this transaction. Everywhere else they do not exist.
 */
export async function openPay(
  workspace: Workspace,
  right: Extract<
    Permission,
    "salary.view" | "salary.edit" | "payroll.edit" | "paySetup.edit" | "payReport.view"
  >
): Promise<Workspace> {
  const narrowed = await narrowTo(workspace, right)
  await showPay(narrowed)
  return narrowed
}

/** For someone who decides about a salary, which needs no right to see all the others. */
export async function showPay({ tx }: Workspace) {
  await tx.execute(sql`select set_config('app.pay', 'on', true)`)
}

/** For someone who decides about a whole payroll. It touches the books of every branch. */
export async function openPayrollForApprover(workspace: Workspace): Promise<Workspace> {
  if (!workspace.access.coversEveryBranch)
    throw new AppError(
      "NOT_ALLOWED",
      "A payroll covers every branch, so someone who works in all of them has to decide."
    )
  await workspace.tx.execute(sql`select set_config('app.branch_ids', 'all', true)`)
  await showPay(workspace)
  return { ...workspace, scope: "all" }
}

/** Taken alone by everything that changes a pay run. Changes to salaries share it. */
export async function lockPayroll({ tx, access }: Workspace) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(pay_lock_key(${access.organisation.id}))`
  )
}

export async function whilePayrollOpen<Result>(
  work: () => Promise<Result>
): Promise<Result> {
  try {
    return await work()
  } catch (error) {
    if (databaseCode(error) !== PAYROLL_LOCKED) throw error
    throw new AppError(
      "CONFLICT",
      "The payroll of this month is already in approval or finished. Use the next month."
    )
  }
}
