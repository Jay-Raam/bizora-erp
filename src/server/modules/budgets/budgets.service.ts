import "server-only"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import { addMonths, formatMonth, startOfFinancialYear } from "@/shared/dates"
import type { BudgetValues } from "@/shared/accounting/budget.schema"
import { accounts, budgets } from "../../db/schema"
import { AppError, notAllowed } from "../../errors"
import { listedIn } from "../access/branch-lists"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"
import { findBranch } from "../organisation/organisation.service"

const budgeted = ({ access }: Workspace, branchId: string) =>
  and(
    eq(accounts.orgId, access.organisation.id),
    inArray(accounts.type, ["income", "expense"]),
    isNull(accounts.closedAt),
    listedIn(accounts.branchIds, branchId)
  )

/** Every account of income and expenses, with the budget of one branch for one month. */
export async function listBudget(workspace: Workspace, branchId: string, month: string) {
  const { tx, access } = workspace
  if (!access.can("budget.view", branchId)) throw notAllowed()
  return tx
    .select({
      accountId: accounts.id,
      name: accounts.name,
      type: sql<"income" | "expense">`${accounts.type}`,
      amount: sql<number>`coalesce(${budgets.amount}, 0)`.mapWith(Number),
    })
    .from(accounts)
    .leftJoin(
      budgets,
      and(
        eq(budgets.orgId, accounts.orgId),
        eq(budgets.accountId, accounts.id),
        eq(budgets.branchId, branchId),
        eq(budgets.month, month)
      )
    )
    .where(budgeted(workspace, branchId))
    .orderBy(sql`${accounts.type} = 'expense'`, accounts.code)
}

/** This month and, when asked, the later months of the same financial year. */
function monthsFrom(month: string, restOfYear: boolean): string[] {
  if (!restOfYear) return [month]
  const nextYear = addMonths(startOfFinancialYear(`${month}-01`), 12)
  const months: string[] = []
  for (let date = `${month}-01`; date < nextYear; date = addMonths(date, 1))
    months.push(date.slice(0, 7))
  return months
}

export async function saveBudget(workspace: Workspace, values: BudgetValues) {
  const { tx, access } = workspace
  const orgId = access.organisation.id
  const { branchId, month, lines, restOfYear } = values
  if (!access.can("budget.edit", branchId)) throw notAllowed()
  const branch = await findBranch(workspace, branchId, true)
  const known = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(budgeted(workspace, branchId))
  const allowed = new Set(known.map((account) => account.id))
  if (lines.some((line) => !allowed.has(line.accountId)))
    throw new AppError("INVALID", "One of the accounts cannot have a budget here.")
  if (lines.length === 0) return

  const months = monthsFrom(month, restOfYear)
  await tx
    .insert(budgets)
    .values(
      months.flatMap((entry) =>
        lines.map((line) => ({ ...line, orgId, branchId, month: entry }))
      )
    )
    .onConflictDoUpdate({
      target: [budgets.orgId, budgets.branchId, budgets.accountId, budgets.month],
      set: { amount: sql`excluded.amount` },
    })
  await recordHistory(workspace, {
    action: "budget.changed",
    entityType: "budget",
    entityId: branch.id,
    label: `${branch.name}, ${formatMonth(month)}${months.length > 1 ? " onwards" : ""}`,
    branchId,
    changes: [],
  })
}
