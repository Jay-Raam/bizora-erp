import "server-only"
import { randomUUID } from "node:crypto"
import { and, eq, isNull, sql } from "drizzle-orm"
import { formatDate, todayInIndia, type IsoDate } from "@/shared/dates"
import { formatMoney, sum, type Paise } from "@/shared/money"
import {
  spreadOver,
  type CostSource,
  type ExtraCostValues,
} from "@/shared/trade/extra-cost"
import { piecesOf } from "@/shared/trade/units"
import { expenses, extraCosts } from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import { loadLines, stockLines } from "../documents/posting"
import { lockDocuments, type Document } from "../documents/settling"
import { recordHistory } from "../history/record"
import {
  checkBooksOpen,
  postEntry,
  reverseEntry,
  systemAccount,
} from "../ledger/ledger.service"
import { addToCost, takeFromCost } from "./revalue"

/**
 * Freight, customs and the like belong to what goods cost. They were written down as an expense
 * before, and move from there to the goods of one bill, each rupee once.
 */

type ExtraCost = typeof extraCosts.$inferSelect

export type CostChoice = {
  source: CostSource
  id: string
  /** The bill that holds the line. */
  documentId: string | null
  accountId: string
  account: string
  name: string
  number: string
  date: IsoDate
  /** What is not on any goods yet. */
  left: Paise
}

/** How far apart the goods and their transport may be written. */
const DAYS = 120

/** Costs near the day of this bill, in its branch, that are not on goods yet. */
async function findChoices(
  { tx, access }: Workspace,
  bill: Document,
  one?: { source: CostSource; id: string }
): Promise<CostChoice[]> {
  const orgId = access.organisation.id
  const near = (day: ReturnType<typeof sql>) =>
    sql`${day} between ${bill.date}::date - ${DAYS}::int and ${bill.date}::date + ${DAYS}::int`
  const only = (source: CostSource, id: ReturnType<typeof sql>) =>
    one ? (one.source === source ? sql`${id} = ${one.id}` : sql`false`) : sql`true`
  const { rows } = await tx.execute<Omit<CostChoice, "left"> & { left: string }>(sql`
    select * from (
      select 'bill' as source, l.id, d.id as "documentId", a.id as "accountId", a.name as account,
        c.name, coalesce(d.number, '') as number, d.date::text as date,
        l.taxable + case when d.buyer->>'gstin' is null then l.cgst + l.sgst + l.igst else 0 end
          - coalesce((select sum(n.taxable + case when d.buyer->>'gstin' is null
                then n.cgst + n.sgst + n.igst else 0 end)
              from document_lines n join documents nd on nd.id = n.document_id
              where n.source_line_id = l.id and nd.status in ('open', 'closed')), 0)
          - coalesce((select sum(x.amount) from extra_costs x
              where x.source_line_id = l.id and x.cancelled_at is null), 0) as left
      from document_lines l
        join documents d on d.org_id = l.org_id and d.id = l.document_id
        join accounts a on a.id = l.account_id
        join contacts c on c.id = d.contact_id
      where l.org_id = ${orgId} and d.kind = 'bill' and d.status = 'open'
        and d.branch_id = ${bill.branchId} and a.type = 'expense' and a.system_key is null
        and ${near(sql`d.date`)} and ${only("bill", sql`l.id`)}
      union all
      select 'expense', e.id, null, a.id, a.name, e.description, e.payee, e.date::text,
        e.amount - coalesce((select sum(x.amount) from extra_costs x
          where x.expense_id = e.id and x.cancelled_at is null), 0)
      from expenses e join accounts a on a.id = e.account_id
      where e.org_id = ${orgId} and e.status = 'paid' and e.branch_id = ${bill.branchId}
        and a.type = 'expense' and a.system_key is null
        and ${near(sql`e.date`)} and ${only("expense", sql`e.id`)}
    ) found where "left" > 0
    order by "documentId" is not distinct from ${bill.id} desc, date desc, id desc limit 100`)
  return rows.map((row) => ({ ...row, left: Number(row.left) }))
}

/** The bill with its goods, for somebody who may change bills. */
async function findGoods(workspace: Workspace, document: Document | undefined) {
  if (document?.kind !== "bill") throw notFound("The bill")
  if (!workspace.access.can("bill.edit", document.branchId)) throw notAllowed()
  if (document.status !== "open")
    throw new AppError("CONFLICT", "Only an issued bill can take a cost.")
  const goods = await stockLines(workspace, await loadLines(workspace, document.id))
  if (goods.length === 0)
    throw new AppError("CONFLICT", "This bill has no goods that are counted in stock.")
  return { bill: document, goods }
}

export async function listCostChoices(workspace: Workspace, documentId: string) {
  const document = (await lockDocuments(workspace, [documentId])).get(documentId)
  const { bill } = await findGoods(workspace, document)
  return findChoices(workspace, bill)
}

export async function addExtraCost(
  workspace: Workspace,
  documentId: string,
  { source, sourceId, amount, by, date }: ExtraCostValues
): Promise<string> {
  const { tx, access } = workspace
  const orgId = access.organisation.id
  const from = await lockSource(workspace, source, sourceId)
  const locked = await lockDocuments(workspace, from ? [documentId, from] : [documentId])
  const { bill, goods } = await findGoods(workspace, locked.get(documentId))
  // An approved change writes the lines of a bill anew, and this hangs on them.
  if ([...locked.values()].some((one) => one.pendingChange))
    throw new AppError("CONFLICT", "A change of this bill is waiting for approval.")
  const [cost] = await findChoices(workspace, bill, { source, id: sourceId })
  if (!cost) throw notFound("This cost")
  if (amount > cost.left)
    throw new AppError(
      "INVALID",
      `Only ${formatMoney(cost.left)} of it is not on goods yet.`,
      "amount"
    )
  const earliest = bill.date > cost.date ? bill.date : cost.date
  if (date < earliest)
    throw new AppError("INVALID", `Use ${formatDate(earliest)} or later.`, "date")
  checkBooksOpen(workspace, date)

  const shares = spreadOver(
    amount,
    goods.map((line) => (by === "value" ? line.cost : piecesOf(line)))
  )
  const kept = await addToCost(
    workspace,
    {
      branchId: bill.branchId,
      date,
      source: { type: "bill", id: bill.id },
      label: `${bill.number}, ${cost.account}`,
    },
    goods.map((line, index) => ({
      itemId: line.itemId!,
      pieces: piecesOf(line),
      amount: shares[index],
    }))
  )
  const parts = goods.map((line, index) => ({
    itemId: line.itemId!,
    amount: shares[index],
    ...kept[index],
  }))
  const toStock = sum(parts.map((part) => part.toStock))
  const id = randomUUID()
  const entry = await postEntry(workspace, {
    branchId: bill.branchId,
    date,
    memo: `${cost.account} in the cost of ${bill.number}`,
    series: "LC",
    source: { type: "extraCost", id },
    lines: [
      line(await systemAccount(workspace, "inventory"), toStock),
      // What was sold already had cost more, too.
      line(await systemAccount(workspace, "cost_of_goods"), amount - toStock),
      line(cost.accountId, -amount),
    ].filter(({ debit, credit }) => debit + credit > 0),
  })
  await tx.insert(extraCosts).values({
    id,
    orgId,
    branchId: bill.branchId,
    documentId,
    sourceLineId: source === "bill" ? sourceId : null,
    expenseId: source === "expense" ? sourceId : null,
    accountId: cost.accountId,
    date,
    amount,
    parts,
    entryId: entry.id,
    createdBy: access.user.id,
  })
  await record(workspace, bill, "costAdded", cost.account, null, amount)
  return id
}

/** Holds what the cost comes from, so that it is neither cancelled nor used twice meanwhile. */
async function lockSource(
  { tx, access }: Workspace,
  source: CostSource,
  id: string
): Promise<string | null> {
  const orgId = access.organisation.id
  if (source === "expense") {
    await tx
      .select({ id: expenses.id })
      .from(expenses)
      .where(and(eq(expenses.orgId, orgId), eq(expenses.id, id)))
      .for("update")
    return null
  }
  const { rows } = await tx.execute<{ id: string }>(
    sql`select document_id as id from document_lines where org_id = ${orgId} and id = ${id}`
  )
  if (!rows[0]) throw notFound("This cost")
  return rows[0].id
}

const line = (accountId: string, amount: Paise) => ({
  accountId,
  debit: Math.max(amount, 0),
  credit: Math.max(-amount, 0),
  note: "",
})

/** Moves it back to its expense. What was sold meanwhile gives its part back as well. */
export async function cancelExtraCost(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const find = () =>
    tx
      .select()
      .from(extraCosts)
      .where(and(eq(extraCosts.orgId, access.organisation.id), eq(extraCosts.id, id)))
  const [seen] = await find()
  if (!seen) throw notFound("This cost")
  if (!access.can("bill.delete", seen.branchId)) throw notAllowed()
  const bill = (await lockDocuments(workspace, [seen.documentId])).get(seen.documentId)!
  const [cost] = await find().for("update")
  if (cost.cancelledAt) throw new AppError("CONFLICT", "This was taken back already.")
  const today = todayInIndia()
  const date = today < cost.date ? cost.date : today
  checkBooksOpen(workspace, date)
  const back = await takeFromCost(
    workspace,
    {
      branchId: cost.branchId,
      date,
      source: { type: "bill", id: bill.id },
      label: `${bill.number}, cost taken back`,
    },
    cost.parts
  )
  const source = { type: "extraCost", id }
  const memo = `Cancelled: cost of ${bill.number}`
  await reverseEntry(workspace, cost.entryId, { date, memo, source })
  // The reversal took everything out of the stock, also for goods that are sold by now.
  const sold = sum(cost.parts.map((part) => part.toStock)) - sum(back)
  if (sold > 0)
    await postEntry(workspace, {
      branchId: cost.branchId,
      date,
      memo: `${memo}, goods sold since`,
      series: "LC",
      source: { type: "extraCost.sold", id },
      lines: [
        line(await systemAccount(workspace, "inventory"), sold),
        line(await systemAccount(workspace, "cost_of_goods"), -sold),
      ],
    })
  await tx
    .update(extraCosts)
    .set({ cancelledAt: new Date() })
    .where(eq(extraCosts.id, id))
  await record(workspace, bill, "costTakenBack", "Cost", cost.amount, null)
}

const record = (
  workspace: Workspace,
  bill: Document,
  what: string,
  field: string,
  before: Paise | null,
  after: Paise | null
) =>
  recordHistory(workspace, {
    action: `bill.${what}`,
    entityType: "bill",
    entityId: bill.id,
    label: bill.number ?? "",
    branchId: bill.branchId,
    changes: [
      {
        field,
        before: before === null ? null : formatMoney(before),
        after: after === null ? null : formatMoney(after),
      },
    ],
  })

// ---------- For bills and expenses ----------

/** True while a cost is on the goods of this bill, or a line of it is on other goods. */
export async function hasExtraCosts({ tx }: Workspace, documentId: string) {
  const { rows } = await tx.execute(sql`select 1 from extra_costs x
    where x.cancelled_at is null and (x.document_id = ${documentId} or x.source_line_id in
      (select l.id from document_lines l where l.document_id = ${documentId})) limit 1`)
  return rows.length > 0
}

export const isExpenseOnGoods = async ({ tx }: Workspace, expenseId: string) =>
  (await tx.$count(
    extraCosts,
    and(eq(extraCosts.expenseId, expenseId), isNull(extraCosts.cancelledAt))
  )) > 0

export type BillCost = Pick<ExtraCost, "id" | "date" | "amount"> & {
  /** False when it was given away from this bill to the goods of another. */
  isHere: boolean
  label: string
  /** The other bill, if there is one. */
  otherId: string | null
}

/** What was added to the goods of this bill, and what this bill gave to others. */
export async function listBillCosts(
  { tx }: Workspace,
  documentId: string
): Promise<BillCost[]> {
  const { rows } = await tx.execute<Omit<BillCost, "amount"> & { amount: string }>(sql`
    select x.id, x.date::text as date, x.amount::text as amount,
      x.document_id = ${documentId} as "isHere",
      case when x.document_id = ${documentId}
        then concat_ws(', ', a.name, coalesce(s.number, e.description))
        else t.number end as label,
      case when x.document_id = ${documentId} then s.id else t.id end as "otherId"
    from extra_costs x
      join accounts a on a.id = x.account_id
      join documents t on t.id = x.document_id
      left join document_lines l on l.id = x.source_line_id
      left join documents s on s.id = l.document_id
      left join expenses e on e.id = x.expense_id
    where x.cancelled_at is null and (x.document_id = ${documentId} or l.document_id = ${documentId})
    order by x.date, x.created_at`)
  return rows.map((row) => ({ ...row, amount: Number(row.amount) }))
}
