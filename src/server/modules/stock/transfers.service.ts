import "server-only"
import { and, eq, inArray, or, sql } from "drizzle-orm"
import type { IsoDate } from "@/shared/dates"
import { addAmounts, documentNumber, taxOn } from "@/shared/gst"
import { formatMoney, sum } from "@/shared/money"
import type { TransferValues } from "@/shared/trade/document.schema"
import { items, stockTransfers, users } from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import {
  contains,
  pageAfter,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import type { Workspace } from "../access/workspace"
import {
  purchaseMonth,
  refuseIfFiled,
  salesMonth,
  whileMonthOpen,
} from "../gst/tax-month"
import { recordHistory } from "../history/record"
import { findOpenItems, gstRatesOnDay, listItemsAt } from "../items/items.service"
import {
  checkBooksOpen,
  postEntry,
  reverseEntry,
  systemAccounts,
  takeNumber,
} from "../ledger/ledger.service"
import { listAllBranches, moveStock, type BranchFacts } from "./stock.service"

type Transfer = typeof stockTransfers.$inferSelect

/**
 * Goods leave one branch now and arrive in the other when somebody there says so. In between,
 * their value waits on the "Between branches" account of the sender.
 *
 * GST treats two branches with different GSTINs as two businesses, so the goods then need a tax
 * invoice. Under one GSTIN a delivery challan is enough and there is no tax.
 */
export async function sendTransfer(
  workspace: Workspace,
  values: TransferValues
): Promise<string> {
  const { tx, access } = workspace
  const { fromBranchId, toBranchId, date, notes } = values
  if (!access.can("transfer.add", fromBranchId)) throw notAllowed()
  const all = await listAllBranches(workspace)
  const from = openBranch(all, fromBranchId)
  const to = openBranch(all, toBranchId)
  checkBooksOpen(workspace, date)
  const found = await findOpenItems(
    workspace,
    values.lines.map((line) => line.itemId),
    fromBranchId
  )
  const uncounted = [...found.values()].find((item) => !item.tracksStock)
  if (uncounted)
    throw new AppError("INVALID", `Stock of ${uncounted.name} is not counted.`)
  const isTaxInvoice = from.gstin !== null && from.gstin !== to.gstin
  const rates = await gstRatesOnDay(workspace, found, date)
  const taxPeriod = isTaxInvoice ? await salesMonth(workspace, from.gstin, date) : null

  const count = await takeNumber(
    workspace,
    from.id,
    isTaxInvoice ? "document transfer invoice" : "document challan",
    date
  )
  const number = documentNumber(from.code, date, isTaxInvoice ? "T" : "H", count)
  const { rows } = await tx.execute<{ id: string }>(sql`select uuidv7() as id`)
  const source = { type: "transfer", id: rows[0].id }
  const moved = await moveStock(
    workspace,
    { branchId: from.id, date, source, label: number },
    values.lines.map(({ itemId, quantity, batch = "" }) => ({
      itemId,
      quantity,
      type: "out",
      cost: 0,
      batch: { number: batch, expiresOn: null },
    }))
  )
  const lines = values.lines.map(({ itemId, quantity }, index) => {
    const { cost: value, batches } = moved[index]
    const gstRate = isTaxInvoice ? rates.get(itemId)! : 0
    return {
      itemId,
      quantity,
      batches,
      value,
      gstRate,
      ...taxOn(value, gstRate, from.stateCode !== to.stateCode),
    }
  })
  const taxes = addAmounts(lines.map((line) => ({ ...line, taxable: line.value })))
  if (taxes.taxable === 0)
    throw new AppError("INVALID", "These goods have no cost yet. Enter their bill first.")

  const account = await systemAccounts(workspace)
  const entry = await postEntry(workspace, {
    branchId: from.id,
    date,
    memo: `Goods sent to ${to.name}, ${number}`,
    series: "ST",
    source,
    lines: nonZero([
      [account.get("between_branches")!, taxes.taxable + taxes.tax, 0],
      [account.get("inventory")!, 0, taxes.taxable],
      [account.get("output_cgst")!, 0, taxes.cgst],
      [account.get("output_sgst")!, 0, taxes.sgst],
      [account.get("output_igst")!, 0, taxes.igst],
    ]),
  })
  const [transfer] = await whileMonthOpen(() =>
    tx
      .insert(stockTransfers)
      .values({
        id: source.id,
        orgId: access.organisation.id,
        fromBranchId,
        toBranchId,
        number,
        isTaxInvoice,
        date,
        notes,
        lines,
        value: taxes.taxable,
        tax: taxes.tax,
        sentEntryId: entry.id,
        taxPeriod,
        createdBy: access.user.id,
      })
      .returning()
  )
  // The branch the goods go to sees these items from now on.
  await listItemsAt(
    workspace,
    lines.map((line) => line.itemId),
    to.id
  )
  await record(workspace, transfer, "sent", from.id, [
    { field: "To", before: null, after: to.name },
    { field: "Value", before: null, after: formatMoney(transfer.value) },
  ])
  return transfer.id
}

function openBranch(all: BranchFacts[], id: string): BranchFacts {
  const branch = all.find((entry) => entry.id === id && entry.open)
  if (!branch) throw notFound("The branch")
  return branch
}

const nonZero = (lines: [accountId: string, debit: number, credit: number][]) =>
  lines
    .filter(([, debit, credit]) => debit > 0 || credit > 0)
    .map(([accountId, debit, credit]) => ({ accountId, debit, credit, note: "" }))

export async function receiveTransfer(workspace: Workspace, id: string, date: IsoDate) {
  const { tx, access } = workspace
  const transfer = await lockTransfer(workspace, id)
  if (!access.can("transfer.edit", transfer.toBranchId)) throw notAllowed()
  if (date < transfer.date)
    throw new AppError("INVALID", "Goods cannot arrive before they were sent.", "date")
  checkBooksOpen(workspace, date)
  const all = await listAllBranches(workspace)
  const from = all.find((branch) => branch.id === transfer.fromBranchId)
  const to = openBranch(all, transfer.toBranchId)
  // A branch without a GSTIN cannot claim the tax back, so it becomes part of the cost.
  const claims = to.gstin !== null
  const costOf = (line: Transfer["lines"][number]) =>
    line.value + (claims ? 0 : line.cgst + line.sgst + line.igst)

  const source = { type: "transfer", id }
  await moveStock(
    workspace,
    { branchId: to.id, date, source, label: transfer.number },
    transfer.lines.map((line) => ({
      itemId: line.itemId,
      quantity: line.quantity,
      type: "in",
      cost: costOf(line),
      parts: line.batches ?? [],
    }))
  )
  const account = await systemAccounts(workspace)
  const tax = (key: "cgst" | "sgst" | "igst") =>
    claims ? sum(transfer.lines.map((line) => line[key])) : 0
  const entry = await postEntry(workspace, {
    branchId: to.id,
    date,
    memo: `Goods received from ${from?.name}, ${transfer.number}`,
    series: "ST",
    source: { type: "transfer.received", id },
    lines: nonZero([
      [account.get("inventory")!, sum(transfer.lines.map(costOf)), 0],
      [account.get("input_cgst")!, tax("cgst"), 0],
      [account.get("input_sgst")!, tax("sgst"), 0],
      [account.get("input_igst")!, tax("igst"), 0],
      [account.get("between_branches")!, 0, transfer.value + transfer.tax],
    ]),
  })
  await whileMonthOpen(async () =>
    tx
      .update(stockTransfers)
      .set({
        status: "received",
        receivedTaxPeriod: transfer.isTaxInvoice
          ? await purchaseMonth(workspace, to.gstin, date)
          : null,
        receivedOn: date,
        receivedBy: access.user.id,
        receivedEntryId: entry.id,
      })
      .where(eq(stockTransfers.id, id))
  )
  await record(workspace, transfer, "received", to.id)
}

/** For goods that never left, or came straight back. */
export async function cancelTransfer(workspace: Workspace, id: string, date: IsoDate) {
  const transfer = await lockTransfer(workspace, id)
  if (!workspace.access.can("transfer.delete", transfer.fromBranchId)) throw notAllowed()
  const on = date < transfer.date ? transfer.date : date
  const from = (await listAllBranches(workspace)).find(
    (branch) => branch.id === transfer.fromBranchId
  )
  await refuseIfFiled(
    workspace,
    from?.gstin ?? null,
    "GSTR-1",
    transfer.taxPeriod,
    "Receive the goods and send them back instead."
  )
  checkBooksOpen(workspace, on)
  const source = { type: "transfer", id }
  await moveStock(
    workspace,
    {
      branchId: transfer.fromBranchId,
      date: on,
      source,
      label: `${transfer.number}, cancelled`,
    },
    transfer.lines.map(({ itemId, quantity, value, batches }) => ({
      itemId,
      quantity,
      type: "in",
      cost: value,
      parts: batches ?? [],
    }))
  )
  await reverseEntry(workspace, transfer.sentEntryId, {
    date: on,
    memo: `Cancelled: goods sent, ${transfer.number}`,
    source,
  })
  await whileMonthOpen(async () =>
    workspace.tx
      .update(stockTransfers)
      .set({ status: "cancelled" })
      .where(eq(stockTransfers.id, id))
  )
  await record(workspace, transfer, "cancelled", transfer.fromBranchId)
}

async function lockTransfer({ tx, access }: Workspace, id: string): Promise<Transfer> {
  const [transfer] = await tx
    .select()
    .from(stockTransfers)
    .where(
      and(eq(stockTransfers.orgId, access.organisation.id), eq(stockTransfers.id, id))
    )
    .for("update")
  if (!transfer) throw notFound("The transfer")
  if (transfer.status !== "sent")
    throw new AppError("CONFLICT", `This transfer is already ${transfer.status}.`)
  return transfer
}

function record(
  workspace: Workspace,
  transfer: Transfer,
  what: string,
  branchId: string,
  changes: { field: string; before: null; after: string }[] = []
) {
  return recordHistory(workspace, {
    action: `transfer.${what}`,
    entityType: "transfer",
    entityId: transfer.id,
    label: transfer.number,
    branchId,
    changes,
  })
}

// ---------- Reading ----------

export type TransferSort = "date" | "value"

const SORT: Record<TransferSort, SortColumn> = {
  date: { column: stockTransfers.date, type: "date" },
  value: { column: stockTransfers.value, type: "bigint" },
}

const inView = (workspace: Workspace) => {
  const { access } = workspace
  if (access.canEverywhere("transfer.view")) return undefined
  const ids = access.branches
    .filter((branch) => access.can("transfer.view", branch.id))
    .map((branch) => branch.id)
  if (ids.length === 0) return sql`false`
  return or(
    inArray(stockTransfers.fromBranchId, ids),
    inArray(stockTransfers.toBranchId, ids)
  )
}

export async function listTransfers(
  workspace: Workspace,
  request: PageRequest<TransferSort> & { status?: Transfer["status"] | null }
) {
  const { tx, access } = workspace
  const page = pageAfter(request, SORT, stockTransfers.id, {
    field: "date",
    descending: true,
  })
  const matches = and(
    eq(stockTransfers.orgId, access.organisation.id),
    inView(workspace),
    request.status ? eq(stockTransfers.status, request.status) : undefined,
    request.search ? contains(stockTransfers.number, request.search) : undefined
  )
  const total = await tx.$count(stockTransfers, matches)
  const rows = await tx
    .select({
      transfer: stockTransfers,
      id: stockTransfers.id,
      sortValue: page.sortValue,
    })
    .from(stockTransfers)
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  const all = await listAllBranches(workspace)
  return page.finish(
    rows.map(({ transfer, ...row }) => ({ ...withNames(all, transfer), ...row })),
    total
  )
}

const withNames = (all: BranchFacts[], transfer: Transfer) => ({
  ...transfer,
  from: all.find((branch) => branch.id === transfer.fromBranchId)?.name ?? "",
  to: all.find((branch) => branch.id === transfer.toBranchId)?.name ?? "",
})

export async function getTransfer(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const [found] = await tx
    .select({ transfer: stockTransfers, createdBy: users.name })
    .from(stockTransfers)
    .leftJoin(users, eq(users.id, stockTransfers.createdBy))
    .where(
      and(
        eq(stockTransfers.orgId, access.organisation.id),
        eq(stockTransfers.id, id),
        inView(workspace)
      )
    )
  if (!found) throw notFound("The transfer")
  const named = await tx
    .select({ id: items.id, name: items.name, unit: items.unit, hsn: items.hsn })
    .from(items)
    .where(
      inArray(
        items.id,
        found.transfer.lines.map((line) => line.itemId)
      )
    )
  const mayDo = (branchId: string) =>
    found.transfer.status === "sent" && access.can("transfer.edit", branchId)
  return {
    ...withNames(await listAllBranches(workspace), found.transfer),
    createdBy: found.createdBy ?? "Someone who left",
    canReceive: mayDo(found.transfer.toBranchId),
    canCancel: mayDo(found.transfer.fromBranchId),
    lines: found.transfer.lines.map((line) => {
      const item = named.find((entry) => entry.id === line.itemId)
      return {
        ...line,
        item: item?.name ?? "",
        unit: item?.unit ?? "",
        hsn: item?.hsn ?? "",
        tax: line.cgst + line.sgst + line.igst,
      }
    }),
  }
}
