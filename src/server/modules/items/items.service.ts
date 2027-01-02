import "server-only"
import { and, desc, eq, inArray, isNull, lte, ne, or, sql } from "drizzle-orm"
import type { IsoDate } from "@/shared/dates"
import { formatRate } from "@/shared/gst"
import { formatMoney, formatQuantity } from "@/shared/money"
import { sameBarcodes } from "@/shared/trade/barcode"
import type { ItemValues } from "@/shared/trade/item.schema"
import { branchStock, itemGstRates, items } from "../../db/schema"
import { outerColumn } from "../../db/outer-column"
import { AppError, isUniqueViolation, notAllowed, notFound } from "../../errors"
import {
  contains,
  pageAfter,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import { showsCost, whereAllowed, type Workspace } from "../access/workspace"
import {
  listedIn,
  mayChange,
  newList,
  sharesBranch,
  takeTurnsFor,
  type BranchList,
} from "../access/branch-lists"
import { findChanges, recordHistory } from "../history/record"
import { hasBatchStock } from "../stock/batches.service"

export type Item = typeof items.$inferSelect

const LABELS = {
  code: "Code",
  name: "Name",
  unit: "Unit",
  pack: "Bigger unit",
  hsn: "HSN or SAC",
  barcode: "Barcode",
  sale: "Selling rate",
  purchase: "Buying rate",
  reorder: "Order again below",
  gst: "GST",
  batches: "Batches",
}

const describe = (item: Item, gst: string) => ({
  ...item,
  sale: formatMoney(item.saleRate),
  purchase: formatMoney(item.purchaseRate),
  reorder: formatQuantity(item.reorderLevel),
  pack: item.packUnit
    ? `${item.packUnit} of ${formatQuantity(item.packSize ?? 0)} ${item.unit}`
    : null,
  batches: item.tracksBatches ? "Yes" : null,
  gst,
})

export async function saveItem(
  workspace: Workspace,
  id: string | null,
  { gstRate, gstFrom, packUnit, packSize, ...typed }: ItemValues
): Promise<string> {
  const { tx, access } = workspace
  // The size goes along with its unit, in both directions.
  const pack =
    packUnit === undefined
      ? {}
      : { packUnit, packSize: packUnit === "" ? null : (packSize ?? null) }
  const values = { ...typed, ...pack }
  const orgId = access.organisation.id
  const before = id ? await lockItem(workspace, id) : null
  const branchIds = before ? before.branchIds : newList(workspace)
  if (!mayChange(workspace, before ? "item.edit" : "item.add", branchIds))
    throw notAllowed()
  if (!before) await refuseSameCode(workspace, values.code, branchIds)
  if (values.barcode && values.barcode !== before?.barcode)
    await refuseSameBarcode(workspace, id, values.barcode, branchIds)
  if (before) {
    const fixed = (["code", "kind", "tracksStock"] as const).find(
      (field) => before[field] !== values[field]
    )
    if (fixed)
      throw new AppError(
        "CONFLICT",
        "The code, the kind and stock counting stay as they are, because past documents use them. Add a new item instead.",
        fixed
      )
  }
  if (before?.tracksBatches && values.tracksBatches === false)
    if (await hasBatchStock(workspace, before.id))
      throw new AppError(
        "CONFLICT",
        "There is stock in batches of this item, so it keeps them until that is gone.",
        "tracksBatches"
      )
  try {
    const {
      name,
      unit,
      hsn,
      barcode,
      tracksBatches,
      saleRate,
      purchaseRate,
      reorderLevel,
    } = values
    const [after] = before
      ? await tx
          .update(items)
          .set({
            ...pack,
            name,
            unit,
            hsn,
            barcode,
            tracksBatches,
            saleRate,
            purchaseRate,
            reorderLevel,
          })
          .where(eq(items.id, before.id))
          .returning()
      : await tx
          .insert(items)
          .values({ ...values, branchIds, orgId })
          .returning()
    const known = before ? await gstRatesOf(workspace, [before.id]) : []
    await tx
      .insert(itemGstRates)
      .values({ orgId, itemId: after.id, startsOn: gstFrom, rate: gstRate })
      .onConflictDoUpdate({
        target: [itemGstRates.itemId, itemGstRates.startsOn],
        set: { rate: gstRate },
      })
    const old = known.find((entry) => entry.startsOn <= gstFrom)
    const gst = `${formatRate(gstRate)} from ${gstFrom}`
    const changes = findChanges(
      LABELS,
      before ? describe(before, old?.rate === gstRate ? gst : ratesText(known)) : {},
      describe(after, gst)
    )
    if (changes.length > 0) {
      await recordHistory(workspace, {
        action: before ? "item.changed" : "item.added",
        entityType: "item",
        entityId: after.id,
        label: after.name,
        changes,
      })
    }
    return after.id
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError("CONFLICT", "Another item already has this code.", "code")
  }
}

/** Within one branch a code stands for one item. */
async function refuseSameCode(workspace: Workspace, code: string, list: BranchList) {
  const { tx, access } = workspace
  await takeTurnsFor(workspace, `item ${code}`)
  const count = await tx.$count(
    items,
    and(
      eq(items.orgId, access.organisation.id),
      eq(items.code, code),
      sharesBranch(items.branchIds, list)
    )
  )
  if (count > 0)
    throw new AppError("CONFLICT", "Another item already has this code.", "code")
}

/** A scan has to mean one thing. Closed items count too, because they can come back. */
async function refuseSameBarcode(
  workspace: Workspace,
  id: string | null,
  barcode: string,
  list: BranchList
) {
  await takeTurnsFor(workspace, `barcode ${barcode}`)
  const [other] = await workspace.tx
    .select({ name: items.name })
    .from(items)
    .where(
      and(
        eq(items.orgId, workspace.access.organisation.id),
        inArray(items.barcode, sameBarcodes(barcode)),
        sharesBranch(items.branchIds, list),
        id ? ne(items.id, id) : undefined
      )
    )
    .limit(1)
  if (other)
    throw new AppError("CONFLICT", `${other.name} already has this barcode.`, "barcode")
}

const ratesText = (rates: { startsOn: IsoDate; rate: number }[]) =>
  rates.length > 0 ? `${formatRate(rates[0].rate)} from ${rates[0].startsOn}` : ""

export async function setItemClosed(workspace: Workspace, id: string, closed: boolean) {
  const { tx } = workspace
  const item = await lockItem(workspace, id)
  if (!mayChange(workspace, "item.delete", item.branchIds)) throw notAllowed()
  if ((item.closedAt !== null) === closed) return
  const left = await tx.$count(
    branchStock,
    and(eq(branchStock.itemId, id), sql`${branchStock.quantity} > 0`)
  )
  if (closed && left > 0)
    throw new AppError("CONFLICT", "There is still stock of this item.")
  await tx
    .update(items)
    .set({ closedAt: closed ? new Date() : null })
    .where(eq(items.id, id))
  await recordHistory(workspace, {
    action: closed ? "item.closed" : "item.reopened",
    entityType: "item",
    entityId: id,
    label: item.name,
  })
}

async function lockItem({ tx, access }: Workspace, id: string): Promise<Item> {
  const [item] = await tx
    .select()
    .from(items)
    .where(and(eq(items.orgId, access.organisation.id), eq(items.id, id)))
    .for("update")
  if (!item) throw notFound("The item")
  return item
}

// ---------- For other modules ----------

/** Adds a branch to the lists of these items, when goods of them are moved there. */
export async function listItemsAt(
  { tx, access }: Workspace,
  ids: string[],
  branchId: string
) {
  await tx
    .update(items)
    .set({ branchIds: sql`array_append(${items.branchIds}, ${branchId}::uuid)` })
    .where(
      and(
        eq(items.orgId, access.organisation.id),
        inArray(items.id, ids),
        sql`not (${branchId}::uuid = any(${items.branchIds}))`
      )
    )
}

/** Open items with these ids, shared so that none can be closed meanwhile. */
export async function findOpenItems(
  { tx, access }: Workspace,
  ids: string[],
  branchId: string
): Promise<Map<string, Item>> {
  const wanted = [...new Set(ids)]
  if (wanted.length === 0) return new Map()
  const found = await tx
    .select()
    .from(items)
    .where(
      and(
        eq(items.orgId, access.organisation.id),
        inArray(items.id, wanted),
        isNull(items.closedAt),
        listedIn(items.branchIds, branchId)
      )
    )
    .orderBy(items.id)
    .for("share")
  if (found.length !== wanted.length) throw notFound("One of the items")
  return new Map(found.map((item) => [item.id, item]))
}

/** Newest first. With a date, only the ones that had started by then. */
async function gstRatesOf({ tx }: Workspace, ids: string[], on?: IsoDate) {
  if (ids.length === 0) return []
  return tx
    .select()
    .from(itemGstRates)
    .where(
      and(
        inArray(itemGstRates.itemId, ids),
        on ? lte(itemGstRates.startsOn, on) : undefined
      )
    )
    .orderBy(desc(itemGstRates.startsOn))
}

/** The GST rate each item had on a day. */
export async function gstRatesOnDay(
  workspace: Workspace,
  found: Map<string, Item>,
  date: IsoDate
): Promise<Map<string, number>> {
  const rates = await gstRatesOf(workspace, [...found.keys()], date)
  return new Map(
    [...found.values()].map((item) => {
      const rate = rates.find((entry) => entry.itemId === item.id)
      if (!rate)
        throw new AppError("INVALID", `${item.name} has no GST rate for this date.`)
      return [item.id, rate.rate]
    })
  )
}

// ---------- Reading ----------

export type ItemSort = "name" | "code" | "stock"

const currentRate = (date: IsoDate) => sql<number>`coalesce((
  select ${itemGstRates.rate} from ${itemGstRates}
  where ${itemGstRates.itemId} = ${outerColumn(items.id)} and ${itemGstRates.startsOn} <= ${date}
  order by ${itemGstRates.startsOn} desc limit 1), 0)`

export async function listItems(
  workspace: Workspace,
  request: PageRequest<ItemSort> & {
    closed?: boolean | null
    /** Only these items, closed ones too. For a form that already has them. */
    ids?: string[] | null
    /** Only items that are at or under the level for ordering again. */
    low?: boolean | null
    /** Exactly this barcode or code, as a scanner reads it. */
    scanned?: string | null
    on: IsoDate
  }
) {
  const { tx, access } = workspace
  const here = whereAllowed(workspace, "item.view", branchStock.branchId) ?? sql`true`
  const total = (column: typeof branchStock.quantity | typeof branchStock.value) =>
    sql<number>`coalesce((select sum(${column}) from ${branchStock}
      where ${branchStock.orgId} = ${outerColumn(items.orgId)} and ${branchStock.itemId} = ${outerColumn(items.id)}
        and ${here}), 0)::bigint`.mapWith(Number)
  const stock = total(branchStock.quantity)
  const sort: Record<ItemSort, SortColumn> = {
    name: { column: items.name, type: "text" },
    code: { column: items.code, type: "text" },
    stock: { column: stock, type: "bigint" },
  }
  const page = pageAfter(request, sort, items.id, { field: "name", descending: false })
  const matches = and(
    eq(items.orgId, access.organisation.id),
    request.ids
      ? inArray(items.id, request.ids)
      : request.closed
        ? sql`${items.closedAt} is not null`
        : isNull(items.closedAt),
    request.low
      ? and(
          eq(items.tracksStock, true),
          sql`${items.reorderLevel} > 0`,
          sql`${stock} <= ${items.reorderLevel}`
        )
      : undefined,
    request.search
      ? or(
          contains(items.name, request.search),
          contains(items.code, request.search),
          contains(items.hsn, request.search),
          contains(items.barcode, request.search)
        )
      : undefined,
    request.scanned ? scannedAs(workspace, request.scanned) : undefined
  )
  const count = await tx.$count(items, matches)
  const rows = await tx
    .select({
      item: items,
      id: items.id,
      gstRate: currentRate(request.on),
      stock,
      value: total(branchStock.value),
      sortValue: page.sortValue,
    })
    .from(items)
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  const costs = showsCost(workspace)
  return page.finish(
    rows.map(({ item, ...row }) => ({
      ...item,
      ...row,
      purchaseRate: costs ? item.purchaseRate : null,
      value: costs ? row.value : null,
    })),
    count
  )
}

/** A barcode goes before a code that looks the same. */
const scannedAs = ({ access }: Workspace, scanned: string) => {
  const same = inArray(items.barcode, sameBarcodes(scanned))
  return or(
    same,
    and(
      eq(items.code, scanned),
      sql`not exists (select 1 from items other where other.org_id = ${access.organisation.id}
        and other.closed_at is null and other.barcode in (${sql.join(
          sameBarcodes(scanned).map((code) => sql`${code}`),
          sql`, `
        )}))`
    )
  )
}

export async function getItem(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const [item] = await tx
    .select()
    .from(items)
    .where(and(eq(items.orgId, access.organisation.id), eq(items.id, id)))
  if (!item) throw notFound("The item")
  const costs = showsCost(workspace)
  const inBranches = await tx
    .select({
      branchId: branchStock.branchId,
      quantity: branchStock.quantity,
      value: branchStock.value,
    })
    .from(branchStock)
    .where(
      and(
        eq(branchStock.orgId, access.organisation.id),
        eq(branchStock.itemId, id),
        whereAllowed(workspace, "item.view", branchStock.branchId)
      )
    )
  return {
    ...item,
    purchaseRate: costs ? item.purchaseRate : null,
    gstRates: await gstRatesOf(workspace, [id]),
    branches: inBranches.map((row) => ({
      ...row,
      branch: access.branches.find((branch) => branch.id === row.branchId)?.name ?? "",
      value: costs ? row.value : null,
    })),
  }
}
