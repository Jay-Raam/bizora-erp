import "server-only"
import { and, eq, inArray, sql } from "drizzle-orm"
import { addDays, formatDate, todayInIndia, type IsoDate } from "@/shared/dates"
import { formatQuantity, sum, type Thousandths } from "@/shared/money"
import {
  chooseBatches,
  describeBatch,
  isExpired,
  type BatchPart,
  type BatchValues,
} from "@/shared/trade/batch"
import { batches, batchStock, items } from "../../db/schema"
import { AppError, isUniqueViolation, notAllowed, notFound } from "../../errors"
import {
  countRows,
  pageAfter,
  searchPattern,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import { mayChange } from "../access/branch-lists"
import { whereAllowed, type Workspace } from "../access/workspace"
import { findChanges, recordHistory } from "../history/record"
import type { StockChange } from "./stock.service"

/**
 * Which goods of an item are on the shelf. The stock of an item can be more than its batches
 * together: what came in before the item had batches, has none.
 *
 * Only the stock service moves batches, and it has locked the stock of the item before.
 */

export type Shelf = {
  item: { id: string; name: string }
  batches: Map<string, BatchPart>
}

/** The batches in one branch, for those of the items that have batches. */
export async function openShelves(
  { tx, access }: Workspace,
  branchId: string,
  itemIds: string[]
): Promise<Map<string, Shelf>> {
  const orgId = access.organisation.id
  // Shared, so that nobody switches the batches off meanwhile.
  const tracked = await tx
    .select({ id: items.id, name: items.name })
    .from(items)
    .where(
      and(
        eq(items.orgId, orgId),
        inArray(items.id, [...new Set(itemIds)]),
        eq(items.tracksBatches, true)
      )
    )
    .orderBy(items.id)
    .for("share")
  if (tracked.length === 0) return new Map()
  const rows = await tx
    .select({
      id: batches.id,
      itemId: batches.itemId,
      number: batches.number,
      expiresOn: batches.expiresOn,
      quantity: sql<number>`coalesce(${batchStock.quantity}, 0)`.mapWith(Number),
    })
    .from(batches)
    .leftJoin(
      batchStock,
      and(eq(batchStock.batchId, batches.id), eq(batchStock.branchId, branchId))
    )
    .where(
      and(
        eq(batches.orgId, orgId),
        inArray(
          batches.itemId,
          tracked.map((item) => item.id)
        )
      )
    )
  return new Map(
    tracked.map((item) => [
      item.id,
      {
        item,
        batches: new Map(
          rows
            .filter((row) => row.itemId === item.id)
            .map(({ id, number, expiresOn, quantity }) => [
              id,
              { id, number, expiresOn, quantity },
            ])
        ),
      },
    ])
  )
}

type Movement = { date: IsoDate; onlyFresh?: boolean }

/** Moves the batches of one change, and returns them. What has no batch is left out. */
export async function moveBatches(
  workspace: Workspace,
  { date, onlyFresh = false }: Movement,
  shelf: Shelf,
  /** The stock of the item before, with and without batches. */
  there: Thousandths,
  { type, quantity, batch, parts }: StockChange
): Promise<BatchPart[]> {
  const add = (part: BatchPart, sign: 1 | -1) => {
    const now = shelf.batches.get(part.id)?.quantity ?? 0
    shelf.batches.set(part.id, { ...part, quantity: now + sign * part.quantity })
  }
  if (type === "in") {
    const coming =
      parts ??
      (batch ? [{ ...(await findOrAdd(workspace, shelf, batch)), quantity }] : [])
    coming.forEach((part) => add(part, 1))
    return coming
  }

  const leaving = parts
    ? checkThere(shelf, parts)
    : batch?.number
      ? checkThere(shelf, [
          { ...findChosen(shelf, batch.number, onlyFresh ? date : null), quantity },
        ])
      : []
  leaving.forEach((part) => add(part, -1))
  const rest = quantity - sum(leaving.map((part) => part.quantity))
  if (rest === 0) return leaving

  const inBatches = sum([...shelf.batches.values()].map((part) => part.quantity))
  const loose = there - sum(leaving.map((part) => part.quantity)) - inBatches
  const chosen = chooseBatches(
    [...shelf.batches.values()],
    loose,
    rest,
    onlyFresh ? date : null
  )
  if (chosen.short > 0)
    throw new AppError(
      "CONFLICT",
      `${formatQuantity(chosen.short)} of the ${shelf.item.name} that is left has expired, so it cannot be sold.`
    )
  chosen.parts.forEach((part) => add(part, -1))
  return [...leaving, ...chosen.parts]
}

const sameNumber = (shelf: Shelf, number: string) =>
  [...shelf.batches.values()].find(
    (batch) => batch.number.toLowerCase() === number.toLowerCase()
  )

function findChosen(shelf: Shelf, number: string, freshOn: IsoDate | null) {
  const batch = sameNumber(shelf, number)
  if (!batch) throw new AppError("INVALID", `${shelf.item.name} has no batch ${number}.`)
  if (freshOn && isExpired(batch.expiresOn, freshOn))
    throw new AppError(
      "CONFLICT",
      `Batch ${batch.number} of ${shelf.item.name} expired on ${formatDate(batch.expiresOn!)}, so it cannot be sold.`
    )
  return batch
}

/** Batches that are still there as they were, or a clear answer why not. */
function checkThere(shelf: Shelf, parts: BatchPart[]): BatchPart[] {
  for (const part of parts) {
    const there = shelf.batches.get(part.id)?.quantity ?? 0
    if (part.quantity > there)
      throw new AppError(
        "CONFLICT",
        `Not enough of batch ${part.number} of ${shelf.item.name}. This needs ${formatQuantity(part.quantity)}, and ${formatQuantity(there)} are there.`
      )
  }
  return parts
}

async function findOrAdd(
  { tx, access }: Workspace,
  shelf: Shelf,
  { number, expiresOn }: { number: string; expiresOn: IsoDate | null }
) {
  const { item } = shelf
  if (!number) throw new AppError("INVALID", `Enter the batch number of ${item.name}.`)
  let known = sameNumber(shelf, number)
  if (!known) {
    const columns = {
      id: batches.id,
      number: batches.number,
      expiresOn: batches.expiresOn,
    }
    const [added] = await tx
      .insert(batches)
      .values({ orgId: access.organisation.id, itemId: item.id, number, expiresOn })
      .onConflictDoNothing()
      .returning(columns)
    if (added) return added
    // Another branch added it at the same moment.
    const [other] = await tx
      .select(columns)
      .from(batches)
      .where(
        and(eq(batches.itemId, item.id), sql`lower(${batches.number}) = lower(${number})`)
      )
    known = { ...other, quantity: 0 }
  }
  if (expiresOn && expiresOn !== known.expiresOn)
    throw new AppError(
      "CONFLICT",
      `Batch ${known.number} of ${item.name} is known already${known.expiresOn ? `, and expires on ${formatDate(known.expiresOn)}` : " without an expiry date"}. Use the same date, or correct the batch on the page of the item.`
    )
  return { id: known.id, number: known.number, expiresOn: known.expiresOn }
}

export async function saveShelves(
  { tx, access }: Workspace,
  branchId: string,
  shelves: Map<string, Shelf>
) {
  const rows = [...shelves.values()].flatMap((shelf) =>
    [...shelf.batches.values()].map(({ id, quantity }) => ({
      orgId: access.organisation.id,
      branchId,
      batchId: id,
      quantity,
    }))
  )
  if (rows.length === 0) return
  await tx
    .insert(batchStock)
    .values(rows)
    .onConflictDoUpdate({
      target: [batchStock.branchId, batchStock.batchId],
      set: { quantity: sql`excluded.quantity` },
      setWhere: sql`${batchStock.quantity} <> excluded.quantity`,
    })
}

/** True while any branch has goods in a batch of this item. */
export const hasBatchStock = async ({ tx, access }: Workspace, itemId: string) =>
  (await tx.$count(
    batchStock,
    and(
      eq(batchStock.orgId, access.organisation.id),
      sql`${batchStock.quantity} > 0`,
      sql`${batchStock.batchId} in (select b.id from batches b where b.item_id = ${itemId})`
    )
  )) > 0

// ---------- Reading ----------

export type BatchSort = "expiresOn" | "item"
/** A batch that never expires comes after all the others. */
const lastDay = sql`coalesce(${batches.expiresOn}, '9999-12-31'::date)`
const SORT: Record<BatchSort, SortColumn> = {
  expiresOn: { column: lastDay, type: "date" },
  item: { column: items.name, type: "text" },
}
export const BATCH_VIEWS = ["all", "soon", "expired"] as const
export type BatchView = (typeof BATCH_VIEWS)[number]
/** How far ahead "soon" looks. */
const SOON = 90

/** What is on the shelves, by batch. */
export async function listBatches(
  workspace: Workspace,
  request: PageRequest<BatchSort> & { view?: BatchView | null; itemId?: string | null }
) {
  const { tx, access } = workspace
  const here = whereAllowed(workspace, "item.view", batchStock.branchId) ?? sql`true`
  const stock =
    sql<number>`coalesce((select sum(${batchStock.quantity}) from ${batchStock}
    where ${batchStock.batchId} = ${batches.id} and ${here}), 0)::bigint`.mapWith(Number)
  const page = pageAfter(request, SORT, batches.id, {
    field: "expiresOn",
    descending: false,
  })
  const today = todayInIndia()
  const search = request.search?.trim()
  const matches = and(
    eq(batches.orgId, access.organisation.id),
    request.itemId ? eq(batches.itemId, request.itemId) : undefined,
    sql`${stock} > 0`,
    // An item that this person does not see is not in here either.
    sql`${batches.itemId} in (select i.id from items i where i.org_id = ${access.organisation.id}${
      search
        ? sql` and (i.name ilike ${searchPattern(search)} or i.code ilike ${searchPattern(search)}
            or ${batches.number} ilike ${searchPattern(search)})`
        : sql``
    })`,
    request.view === "expired"
      ? sql`${batches.expiresOn} < ${today}`
      : request.view === "soon"
        ? sql`${batches.expiresOn} between ${today} and ${addDays(today, SOON)}`
        : undefined
  )
  const total = await countRows(tx, batches, matches)
  const rows = await tx
    .select({
      id: batches.id,
      number: batches.number,
      expiresOn: batches.expiresOn,
      itemId: items.id,
      item: items.name,
      unit: items.unit,
      stock,
      sortValue: page.sortValue,
    })
    .from(batches)
    .innerJoin(items, eq(items.id, batches.itemId))
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return page.finish(rows, total)
}

/** For a number or a day that was typed wrong. Papers that are out already keep what they say. */
export async function changeBatch(
  workspace: Workspace,
  id: string,
  { number, expiresOn }: BatchValues
) {
  const { tx, access } = workspace
  const [found] = await tx
    .select({ batch: batches, item: items })
    .from(batches)
    .innerJoin(items, eq(items.id, batches.itemId))
    .where(and(eq(batches.orgId, access.organisation.id), eq(batches.id, id)))
    .for("update", { of: batches })
  if (!found) throw notFound("The batch")
  if (!mayChange(workspace, "item.edit", found.item.branchIds)) throw notAllowed()
  try {
    await tx.update(batches).set({ number, expiresOn }).where(eq(batches.id, id))
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError("CONFLICT", "This item has a batch with this number.", "number")
  }
  const changes = findChanges(
    { batch: "Batch" },
    { batch: describeBatch(found.batch) },
    { batch: describeBatch({ number, expiresOn }) }
  )
  if (changes.length > 0)
    await recordHistory(workspace, {
      action: "item.batch",
      entityType: "item",
      entityId: found.item.id,
      label: found.item.name,
      changes,
    })
}
