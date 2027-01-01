import "server-only"
import { and, eq, inArray, or, sql } from "drizzle-orm"
import { formatDate } from "@/shared/dates"
import { documentNumber } from "@/shared/gst"
import {
  formatMoney,
  formatQuantity,
  MAX_AMOUNT,
  multiplyByQuantity,
  shareOf,
  sum,
} from "@/shared/money"
import type { AdjustmentValues } from "@/shared/trade/document.schema"
import {
  accounts,
  branches,
  items,
  stockAdjustments,
  users,
  type AdjustmentLine,
} from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import {
  contains,
  pageAfter,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import { whereAllowed, type Workspace } from "../access/workspace"
import { requestApproval, withdrawRequest } from "../approvals/approvals.service"
import { registerApprovalSubject } from "../approvals/subjects"
import { recordHistory } from "../history/record"
import { findOpenItems } from "../items/items.service"
import {
  checkBooksOpen,
  postEntry,
  systemAccount,
  takeNumber,
} from "../ledger/ledger.service"
import { findBranch } from "../organisation/organisation.service"
import { moveStock, stockNow } from "./stock.service"

type Adjustment = typeof stockAdjustments.$inferSelect

/** Corrects stock after counting, damage or theft, and for the goods of a new branch. */
export async function adjustStock(
  workspace: Workspace,
  values: AdjustmentValues
): Promise<{ id: string; status: Adjustment["status"] }> {
  const { tx, access } = workspace
  if (!access.can("adjustment.add", values.branchId)) throw notAllowed()
  await findBranch(workspace, values.branchId, true)
  checkBooksOpen(workspace, values.date)
  await checkAccount(workspace, values.accountId)
  const found = await findOpenItems(
    workspace,
    values.lines.map((line) => line.itemId),
    values.branchId
  )
  const uncounted = [...found.values()].find((item) => !item.tracksStock)
  if (uncounted)
    throw new AppError("INVALID", `Stock of ${uncounted.name} is not counted.`)

  const [adjustment] = await tx
    .insert(stockAdjustments)
    .values({
      ...values,
      orgId: access.organisation.id,
      amount: await estimate(workspace, values.branchId, values.lines),
      status: "approval",
      createdBy: access.user.id,
    })
    .returning()
  const waits = await requestApproval(workspace, {
    kind: "adjustment",
    subjectId: adjustment.id,
    subjectVersion: 1,
    branchId: adjustment.branchId,
    title: adjustment.reason,
    amount: adjustment.amount,
  })
  if (!waits) await post(workspace, adjustment)
  return { id: adjustment.id, status: waits ? "approval" : "posted" }
}

async function checkAccount({ tx, access }: Workspace, id: string) {
  const [account] = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.orgId, access.organisation.id), eq(accounts.id, id)))
  if (!account) throw notFound("The account")
  const isDifference = account.systemKey === "stock_differences"
  // Opening stock goes against the owner's capital.
  const fits =
    isDifference ||
    (account.systemKey === null && ["expense", "equity"].includes(account.type))
  if (!fits)
    throw new AppError("INVALID", "Choose an expense or capital account.", "accountId")
}

/** The value for approval rules. The exact cost is only known when the stock moves. */
async function estimate(workspace: Workspace, branchId: string, lines: AdjustmentLine[]) {
  const levels = await stockNow(
    workspace,
    branchId,
    lines.map((line) => line.itemId)
  )
  const total = sum(
    lines.map(({ itemId, quantity, unitCost }) => {
      if (quantity > 0) return multiplyByQuantity(unitCost, quantity)
      const level = levels.get(itemId)
      return level && level.quantity > 0
        ? shareOf(level.value, Math.min(-quantity, level.quantity), level.quantity)
        : 0
    })
  )
  if (total > MAX_AMOUNT) throw new AppError("INVALID", "This amount is too large.")
  return total
}

async function post(workspace: Workspace, adjustment: Adjustment) {
  const { tx } = workspace
  const { branchId, date, lines, reason, accountId } = adjustment
  const branch = await findBranch(workspace, branchId, true)
  checkBooksOpen(workspace, date)
  const count = await takeNumber(workspace, branchId, "document adjustment", date)
  const number = documentNumber(branch.code, date, "A", count)
  const source = { type: "adjustment", id: adjustment.id }
  const moved = await moveStock(
    workspace,
    { branchId, date, source, label: number },
    lines.map(({ itemId, quantity, unitCost, batch = "", expiresOn = null }) => ({
      itemId,
      batch: { number: batch, expiresOn },
      ...(quantity > 0
        ? { type: "in", quantity, cost: multiplyByQuantity(unitCost, quantity) }
        : { type: "out", quantity: -quantity, cost: 0 }),
    }))
  )
  const costs = moved.map(({ cost }) => cost)
  const added = sum(costs.filter((_, index) => lines[index].quantity > 0))
  const removed = sum(costs.filter((_, index) => lines[index].quantity < 0))
  const entryLines = [
    ...bothSides(await systemAccount(workspace, "inventory"), added, removed),
    ...bothSides(accountId, removed, added),
  ]
  // Goods that cost nothing change the shelves, but not the books.
  const entry =
    entryLines.length > 0
      ? await postEntry(workspace, {
          branchId,
          date,
          memo: `Stock corrected, ${number}: ${reason}`,
          series: "SA",
          source,
          lines: entryLines,
        })
      : null
  await tx
    .update(stockAdjustments)
    .set({ status: "posted", number, amount: added + removed, entryId: entry?.id })
    .where(eq(stockAdjustments.id, adjustment.id))
  await recordHistory(workspace, {
    action: "stock.adjusted",
    entityType: "adjustment",
    entityId: adjustment.id,
    label: `${number}: ${reason}`,
    branchId,
    changes: [
      { field: "Added", before: null, after: formatMoney(added) },
      { field: "Taken away", before: null, after: formatMoney(removed) },
    ].filter((_, index) => [added, removed][index] > 0),
  })
}

const bothSides = (accountId: string, debit: number, credit: number) =>
  [
    { accountId, debit, credit: 0, note: "" },
    { accountId, debit: 0, credit, note: "" },
  ].filter((line) => line.debit > 0 || line.credit > 0)

async function lockAdjustment({ tx, access }: Workspace, id: string) {
  const [adjustment] = await tx
    .select()
    .from(stockAdjustments)
    .where(
      and(eq(stockAdjustments.orgId, access.organisation.id), eq(stockAdjustments.id, id))
    )
    .for("update")
  if (!adjustment) throw notFound("The stock correction")
  return adjustment
}

const setStopped = (workspace: Workspace, id: string) =>
  workspace.tx
    .update(stockAdjustments)
    .set({ status: "stopped" })
    .where(and(eq(stockAdjustments.id, id), eq(stockAdjustments.status, "approval")))

export async function withdrawAdjustment(workspace: Workspace, id: string) {
  await withdrawRequest(workspace, "adjustment", id)
  const adjustment = await lockAdjustment(workspace, id)
  if (!workspace.access.can("adjustment.add", adjustment.branchId)) throw notAllowed()
  await setStopped(workspace, id)
}

registerApprovalSubject("adjustment", {
  sensitive: false,
  onApproved: async (workspace, id) => {
    const adjustment = await lockAdjustment(workspace, id)
    if (adjustment.status !== "approval")
      throw new AppError("CONFLICT", "This stock correction is already finished.")
    await post(workspace, adjustment)
  },
  onStopped: async (workspace, id) => {
    await setStopped(workspace, id)
  },
  describe: async (workspace, id) => {
    const adjustment = await getAdjustment(workspace, id)
    return {
      summary: `Stock of ${adjustment.branch}, dated ${formatDate(adjustment.date)}`,
      path: `/stock/adjustments?open=${id}`,
      details: adjustment.lines.map((line) => ({
        label: line.item,
        value: `${line.quantity > 0 ? "+" : "−"}${formatQuantity(Math.abs(line.quantity))} ${line.unit}`,
      })),
    }
  },
})

// ---------- Reading ----------

export type AdjustmentSort = "date" | "amount"

const SORT: Record<AdjustmentSort, SortColumn> = {
  date: { column: stockAdjustments.date, type: "date" },
  amount: { column: stockAdjustments.amount, type: "bigint" },
}

const listFields = {
  id: stockAdjustments.id,
  number: stockAdjustments.number,
  date: stockAdjustments.date,
  reason: stockAdjustments.reason,
  amount: stockAdjustments.amount,
  status: stockAdjustments.status,
  branch: branches.name,
  createdBy: users.name,
}

export async function listAdjustments(
  workspace: Workspace,
  request: PageRequest<AdjustmentSort>
) {
  const { tx, access } = workspace
  const page = pageAfter(request, SORT, stockAdjustments.id, {
    field: "date",
    descending: true,
  })
  const matches = and(
    eq(stockAdjustments.orgId, access.organisation.id),
    whereAllowed(workspace, "adjustment.view", stockAdjustments.branchId),
    request.search
      ? or(
          contains(stockAdjustments.reason, request.search),
          contains(sql`coalesce(${stockAdjustments.number}, '')`, request.search)
        )
      : undefined
  )
  const total = await tx.$count(stockAdjustments, matches)
  const rows = await tx
    .select({ ...listFields, sortValue: page.sortValue })
    .from(stockAdjustments)
    .innerJoin(branches, eq(branches.id, stockAdjustments.branchId))
    .leftJoin(users, eq(users.id, stockAdjustments.createdBy))
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return page.finish(
    rows.map((row) => ({ ...row, createdBy: row.createdBy ?? "Someone who left" })),
    total
  )
}

export async function getAdjustment(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const [adjustment] = await tx
    .select({ ...listFields, account: accounts.name, lines: stockAdjustments.lines })
    .from(stockAdjustments)
    .innerJoin(branches, eq(branches.id, stockAdjustments.branchId))
    .innerJoin(accounts, eq(accounts.id, stockAdjustments.accountId))
    .leftJoin(users, eq(users.id, stockAdjustments.createdBy))
    .where(
      and(eq(stockAdjustments.orgId, access.organisation.id), eq(stockAdjustments.id, id))
    )
  if (!adjustment) throw notFound("The stock correction")
  const named = await tx
    .select({ id: items.id, name: items.name, unit: items.unit })
    .from(items)
    .where(
      inArray(
        items.id,
        adjustment.lines.map((line) => line.itemId)
      )
    )
  return {
    ...adjustment,
    createdBy: adjustment.createdBy ?? "Someone who left",
    lines: adjustment.lines.map((line) => {
      const item = named.find((entry) => entry.id === line.itemId)
      return { ...line, item: item?.name ?? "", unit: item?.unit ?? "" }
    }),
  }
}
