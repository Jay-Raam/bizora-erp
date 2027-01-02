import "server-only"
import { refuseDemo } from "../access/demo"
import { and, eq, isNull, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { formatDate, todayInIndia } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { findFileType, LARGEST_FILE, safeFileName } from "@/shared/people/files"
import type {
  ClaimValues,
  ExpenseStatus,
  ExpenseValues,
} from "@/shared/trade/expense.schema"
import { accounts, branches, employees, expenseBills, expenses } from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import { decryptBytes, encrypt } from "../../security/crypto"
import {
  countRows,
  pageAfter,
  searchPattern,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import { listedIn } from "../access/branch-lists"
import { whereAllowed, type Workspace } from "../access/workspace"
import {
  askManager,
  requestApproval,
  withdrawRequest,
} from "../approvals/approvals.service"
import { registerApprovalSubject } from "../approvals/subjects"
import { requireMe } from "../employees/employees.service"
import { recordHistory } from "../history/record"
import { checkBooksOpen, postEntry, reverseEntry } from "../ledger/ledger.service"
import { isExpenseOnGoods } from "../stock/extra-costs.service"

type Expense = typeof expenses.$inferSelect

const orgOf = (workspace: Workspace) => workspace.access.organisation.id
const conflict = (message: string) => new AppError("CONFLICT", message)

// ---------- Writing ----------

/** Money the business spent and paid at once. */
export async function recordExpense(
  workspace: Workspace,
  values: ExpenseValues
): Promise<{ id: string; status: ExpenseStatus }> {
  const { tx, access } = workspace
  if (!access.can("expense.add", values.branchId)) throw notAllowed()
  checkBooksOpen(workspace, values.date)
  await checkCategory(workspace, values.accountId, values.branchId)
  await checkMoney(workspace, values.paidFromId, values.branchId)
  const [expense] = await tx
    .insert(expenses)
    .values({
      ...values,
      orgId: orgOf(workspace),
      status: "approval",
      createdBy: access.user.id,
    })
    .returning()
  await record(workspace, expense, "recorded")
  const waits = await ask(workspace, expense)
  if (!waits) await pay(workspace, expense, expense.paidFromId!, expense.date)
  return { id: expense.id, status: waits ? "approval" : "paid" }
}

/** What an employee spent for the business. Their manager decides, then finance pays it back. */
export async function claimExpense(
  workspace: Workspace,
  values: ClaimValues
): Promise<{ id: string; status: ExpenseStatus }> {
  const { tx, access } = workspace
  const me = await requireMe(workspace)
  await checkCategory(workspace, values.accountId, me.branchId)
  const [expense] = await tx
    .insert(expenses)
    .values({
      ...values,
      orgId: orgOf(workspace),
      branchId: me.branchId,
      employeeId: me.id,
      payee: me.name,
      status: "approval",
      createdBy: access.user.id,
    })
    .returning()
  await record(workspace, expense, "claimed")
  const waits = await ask(
    workspace,
    expense,
    await askManager(workspace, "expense", me.branchId)
  )
  if (!waits) await setStatus(workspace, expense.id, "approved")
  return { id: expense.id, status: waits ? "approval" : "approved" }
}

const ask = (
  workspace: Workspace,
  expense: Expense,
  otherwise?: Parameters<typeof requestApproval>[1]["otherwise"]
) =>
  requestApproval(workspace, {
    kind: "expense",
    subjectId: expense.id,
    subjectVersion: 1,
    branchId: expense.branchId,
    title: `${expense.description}, ${expense.payee || formatDate(expense.date)}`,
    amount: expense.amount,
    otherwise,
  })

/** Pays an approved claim back. */
export async function payExpense(
  workspace: Workspace,
  id: string,
  { date, paidFromId }: { date: string; paidFromId: string }
) {
  const expense = await lockExpense(workspace, id)
  if (!workspace.access.can("expense.edit", expense.branchId)) throw notAllowed()
  if (expense.status !== "approved") throw conflict("Only an approved claim can be paid.")
  if (date < expense.date)
    throw new AppError("INVALID", "It cannot be paid before it was spent.", "date")
  await checkMoney(workspace, paidFromId, expense.branchId)
  await pay(workspace, expense, paidFromId, date)
}

async function pay(
  workspace: Workspace,
  expense: Expense,
  paidFromId: string,
  date: string
) {
  const amount = expense.amount
  const entry = await postEntry(workspace, {
    branchId: expense.branchId,
    date,
    memo: `Expense: ${expense.description}${expense.payee ? `, ${expense.payee}` : ""}`,
    series: "EX",
    source: { type: "expense", id: expense.id },
    lines: [
      { accountId: expense.accountId, debit: amount, credit: 0, note: "" },
      { accountId: paidFromId, debit: 0, credit: amount, note: "" },
    ],
  })
  await workspace.tx
    .update(expenses)
    .set({ status: "paid", paidFromId, paidOn: date, entryId: entry.id })
    .where(eq(expenses.id, expense.id))
  await record(workspace, expense, "paid")
}

/** One's own claim while it waits, or any expense with the right to cancel. */
export async function cancelExpense(workspace: Workspace, id: string) {
  const { access } = workspace
  const found = await lockExpense(workspace, id)
  const isOwnWaiting = found.createdBy === access.user.id && found.status === "approval"
  if (!isOwnWaiting && !access.can("expense.delete", found.branchId)) throw notAllowed()
  if (found.status === "cancelled" || found.status === "stopped")
    throw conflict("This is already finished.")
  if (await isExpenseOnGoods(workspace, id))
    throw conflict("This is in the cost of goods. Take it back on their bill first.")
  // The request is locked before the record, as when it is decided.
  if (found.status === "approval") await withdrawRequest(workspace, "expense", id)
  if (found.entryId) {
    const today = todayInIndia()
    const date = today < found.paidOn! ? found.paidOn! : today
    checkBooksOpen(workspace, date)
    await reverseEntry(workspace, found.entryId, {
      date,
      memo: `Cancelled: expense ${found.description}`,
      source: { type: "expense", id },
    })
  }
  await setStatus(workspace, id, "cancelled")
  await record(workspace, found, "cancelled")
}

const setStatus = ({ tx }: Workspace, id: string, status: ExpenseStatus) =>
  tx.update(expenses).set({ status }).where(eq(expenses.id, id))

async function lockExpense(workspace: Workspace, id: string): Promise<Expense> {
  const [expense] = await workspace.tx
    .select()
    .from(expenses)
    .where(and(eq(expenses.orgId, orgOf(workspace)), eq(expenses.id, id)))
    .for("update")
  if (!expense) throw notFound("The expense")
  return expense
}

/** What money can be spent on: accounts of expenses that people choose themselves. */
export async function listCategories(workspace: Workspace, branchId?: string) {
  const { tx } = workspace
  return tx
    .select({ id: accounts.id, name: accounts.name })
    .from(accounts)
    .where(
      and(
        eq(accounts.orgId, orgOf(workspace)),
        eq(accounts.type, "expense"),
        isNull(accounts.systemKey),
        isNull(accounts.closedAt),
        branchId ? listedIn(accounts.branchIds, branchId) : undefined
      )
    )
    .orderBy(accounts.name)
}

async function checkCategory(workspace: Workspace, id: string, branchId: string) {
  const known = await listCategories(workspace, branchId)
  if (!known.some((account) => account.id === id))
    throw new AppError("INVALID", "Choose what it was for.", "accountId")
}

async function checkMoney(workspace: Workspace, id: string, branchId: string) {
  const [account] = await workspace.tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.orgId, orgOf(workspace)),
        eq(accounts.id, id),
        eq(accounts.holdsMoney, true),
        isNull(accounts.closedAt),
        listedIn(accounts.branchIds, branchId)
      )
    )
  if (!account)
    throw new AppError("INVALID", "Choose a cash or bank account.", "paidFromId")
}

async function record(workspace: Workspace, expense: Expense, what: string) {
  await recordHistory(workspace, {
    action: `expense.${what}`,
    entityType: "expense",
    entityId: expense.id,
    label: expense.payee
      ? `${expense.description}, ${expense.payee}`
      : expense.description,
    branchId: expense.branchId,
    changes: [{ field: "Amount", before: null, after: formatMoney(expense.amount) }],
  })
}

// ---------- The bill itself ----------

/** Ties the contents to their record, so they cannot be moved to another one and read there. */
const contextOf = (organisationId: string, expenseId: string) =>
  `expense-bill:${organisationId}:${expenseId}`

const billOf = (workspace: Workspace, expenseId: string) =>
  and(eq(expenseBills.orgId, orgOf(workspace)), eq(expenseBills.expenseId, expenseId))

const hasBill = async (workspace: Workspace, expenseId: string) =>
  (await workspace.tx.$count(expenseBills, billOf(workspace, expenseId))) > 0

/**
 * Whoever claimed or recorded it may attach the bill, and so may those who record or pay
 * expenses. Once somebody approved a bill, it cannot be swapped for another.
 */
export async function addBill(
  workspace: Workspace,
  expenseId: string,
  fileName: string,
  content: Uint8Array
) {
  if (content.byteLength > LARGEST_FILE)
    throw new AppError("INVALID", "A file can have 4 MB at most.", "file")
  const type = findFileType(content)
  if (!type)
    throw new AppError("INVALID", "Only PDF, JPG and PNG files can be kept here.", "file")
  const { tx, access } = workspace
  refuseDemo(access.user, "attach files")
  const expense = await lockExpense(workspace, expenseId)
  const isOwn = expense.createdBy === access.user.id
  const mayForOthers =
    access.can("expense.add", expense.branchId) ||
    access.can("expense.edit", expense.branchId)
  if (!isOwn && !mayForOthers) throw notFound("The expense")
  if (expense.status === "cancelled" || expense.status === "stopped")
    throw conflict("This expense is finished.")
  const replaces = await hasBill(workspace, expenseId)
  if (replaces && !(isOwn && expense.status === "approval"))
    throw conflict("It has a bill already, which can no longer be changed.")

  const row = {
    name: safeFileName(fileName, type),
    type,
    bytes: content.byteLength,
    sealed: encrypt(content, contextOf(orgOf(workspace), expenseId)),
    addedBy: access.user.id,
  }
  await tx
    .insert(expenseBills)
    .values({
      ...row,
      orgId: orgOf(workspace),
      expenseId,
      branchId: expense.branchId,
    })
    .onConflictDoUpdate({
      target: [expenseBills.orgId, expenseBills.expenseId],
      set: row,
    })
  await record(workspace, expense, replaces ? "billReplaced" : "billAdded")
}

/** For whoever claimed it, those who see expenses, and those asked to approve it. */
export async function openBill(workspace: Workspace, expenseId: string) {
  const { tx, access } = workspace
  const { rows } = await tx.execute(sql`
    select 1 from approval_tasks t
      join approval_requests r on r.org_id = t.org_id and r.id = t.request_id
    where t.org_id = ${orgOf(workspace)} and t.user_id = ${access.user.id}
      and r.kind = 'expense' and r.subject_id = ${expenseId} limit 1`)
  const isAsked = rows.length > 0
  // A manager may belong to another branch than the person who claimed.
  if (isAsked) await tx.execute(sql`select set_config('app.branch_ids', 'all', true)`)

  const [found] = await tx
    .select({
      bill: expenseBills,
      branchId: expenses.branchId,
      createdBy: expenses.createdBy,
    })
    .from(expenseBills)
    .innerJoin(
      expenses,
      and(eq(expenses.orgId, expenseBills.orgId), eq(expenses.id, expenseBills.expenseId))
    )
    .where(billOf(workspace, expenseId))
  const may =
    found &&
    (isAsked ||
      found.createdBy === access.user.id ||
      access.can("expense.view", found.branchId))
  if (!may) throw notFound("The bill")
  const { bill } = found
  return {
    name: bill.name,
    type: bill.type,
    content: decryptBytes(bill.sealed, contextOf(orgOf(workspace), expenseId)),
  }
}

// ---------- Reading ----------

export const EXPENSE_VIEWS = ["all", "approval", "approved", "paid"] as const
export type ExpenseView = (typeof EXPENSE_VIEWS)[number]
export type ExpenseSort = "date" | "amount"

const SORT: Record<ExpenseSort, SortColumn> = {
  date: { column: expenses.date, type: "date" },
  amount: { column: expenses.amount, type: "bigint" },
}

const paidFrom = alias(accounts, "paid_from")

const listFields = {
  id: expenses.id,
  date: expenses.date,
  description: expenses.description,
  payee: expenses.payee,
  category: accounts.name,
  amount: expenses.amount,
  status: expenses.status,
  branch: branches.name,
  isClaim: sql<boolean>`${expenses.employeeId} is not null`,
  paidFrom: paidFrom.name,
  paidOn: expenses.paidOn,
  hasBill: sql<boolean>`exists (select 1 from expense_bills b
    where b.org_id = ${expenses.orgId} and b.expense_id = ${expenses.id})`,
}

const rowsOf = ({ tx }: Workspace, sortValue: ReturnType<typeof sql<string>>) =>
  tx
    .select({ ...listFields, sortValue })
    .from(expenses)
    .innerJoin(accounts, eq(accounts.id, expenses.accountId))
    .innerJoin(branches, eq(branches.id, expenses.branchId))
    .leftJoin(paidFrom, eq(paidFrom.id, expenses.paidFromId))

export async function listExpenses(
  workspace: Workspace,
  request: PageRequest<ExpenseSort> & {
    view?: ExpenseView | null
    id?: string | null
    /** Only one's own claims, which needs no right. */
    mine?: boolean
  }
) {
  const { tx } = workspace
  const page = pageAfter(request, SORT, expenses.id, {
    field: "date",
    descending: true,
  })
  const search = request.search?.trim()
  const me = request.mine ? await requireMe(workspace) : null
  const matches = and(
    eq(expenses.orgId, orgOf(workspace)),
    me
      ? eq(expenses.employeeId, me.id)
      : whereAllowed(workspace, "expense.view", expenses.branchId),
    request.id ? eq(expenses.id, request.id) : undefined,
    request.view && request.view !== "all"
      ? eq(expenses.status, request.view)
      : undefined,
    search
      ? sql`(${expenses.description} ilike ${searchPattern(search)} or ${expenses.payee} ilike ${searchPattern(search)})`
      : undefined
  )
  const total = await countRows(tx, expenses, matches)
  const rows = await rowsOf(workspace, page.sortValue)
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return page.finish(rows, total)
}

// ---------- Approval ----------

registerApprovalSubject("expense", {
  sensitive: false,
  onApproved: async (workspace, id) => {
    const expense = await lockExpense(workspace, id)
    if (expense.status !== "approval") throw conflict("This is already finished.")
    // Spent by the business itself, so the money is gone already. A claim is paid later.
    if (expense.employeeId) await setStatus(workspace, id, "approved")
    else await pay(workspace, expense, expense.paidFromId!, expense.date)
  },
  onStopped: async (workspace, id) => {
    await setStatus(workspace, id, "stopped")
  },
  describe: async (workspace, id) => {
    const expense = await lockExpense(workspace, id)
    const [account] = await workspace.tx
      .select({ name: accounts.name })
      .from(accounts)
      .where(eq(accounts.id, expense.accountId))
    const [employee] = expense.employeeId
      ? await workspace.tx
          .select({ name: employees.name, code: employees.code })
          .from(employees)
          .where(eq(employees.id, expense.employeeId))
      : []
    return {
      summary: expense.description,
      path: `/purchases/expenses?open=${id}`,
      ...((await hasBill(workspace, id)) && { attachment: `/api/expenses/${id}/bill` }),
      details: [
        ...(employee
          ? [{ label: "Claimed by", value: `${employee.name} (${employee.code})` }]
          : [{ label: "Paid to", value: expense.payee || "Not said" }]),
        { label: "For", value: account?.name ?? "Another account" },
        { label: "Date", value: formatDate(expense.date) },
        { label: "Amount", value: formatMoney(expense.amount) },
      ],
    }
  },
})
