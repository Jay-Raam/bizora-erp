import "server-only"
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm"
import type { IsoDate } from "@/shared/dates"
import { formatQuantity, type Paise, type Thousandths } from "@/shared/money"
import type { BatchPart } from "@/shared/trade/batch"
import { branches, branchStock, items, stockMovements } from "../../db/schema"
import { AppError } from "../../errors"
import type { Workspace } from "../access/workspace"
import { whereAllowed } from "../access/workspace"
import { moveBatches, openShelves, saveShelves } from "./batches.service"
import { addStock, takeStock, takeStockAtCost, type StockLevel } from "./stock.rules"

/**
 * The only code that changes stock. The caller posts the same value to the Inventory account,
 * so the books and the shelves always agree.
 */

export type StockChange = {
  itemId: string
  quantity: Thousandths
  /**
   * `in` adds goods at a cost. `out` takes them at the average cost. `back` takes goods away
   * again at exactly what they cost when they came in.
   */
  type: "in" | "out" | "back"
  /** Not used for `out`. */
  cost: Paise
  /** The batch typed for goods that come in, or the one chosen for goods that leave. */
  batch?: { number: string; expiresOn: IsoDate | null }
  /** For goods that go back to where they came from: exactly these batches. */
  parts?: BatchPart[]
}

export type Moved = { cost: Paise; batches: BatchPart[] }

type Movement = {
  branchId: string
  date: IsoDate
  source: { type: string; id: string }
  label: string
  /** For a sale: goods that have expired stay. */
  onlyFresh?: boolean
}

/** Returns what the goods of each change cost and their batches, in the same order. */
export async function moveStock(
  workspace: Workspace,
  movement: Movement,
  changes: StockChange[]
): Promise<Moved[]> {
  if (changes.length === 0) return []
  const { tx, access } = workspace
  const orgId = access.organisation.id
  const levels = await lockLevels(
    workspace,
    movement.branchId,
    changes.map((change) => change.itemId)
  )

  const shelves = await openShelves(
    workspace,
    movement.branchId,
    changes.map((change) => change.itemId)
  )

  const rows: (typeof stockMovements.$inferInsert)[] = []
  const moved: Moved[] = []
  for (const change of changes) {
    const before = levels.get(change.itemId)!
    const { level, cost } = await applyChange(workspace, before, change)
    const shelf = shelves.get(change.itemId)
    const parts = shelf
      ? await moveBatches(workspace, movement, shelf, before.quantity, change)
      : []
    levels.set(change.itemId, level)
    moved.push({ cost, batches: parts })
    const sign = change.type === "in" ? 1 : -1
    rows.push({
      orgId,
      branchId: movement.branchId,
      itemId: change.itemId,
      date: movement.date,
      quantity: sign * change.quantity,
      value: sign * cost,
      quantityAfter: level.quantity,
      valueAfter: level.value,
      sourceType: movement.source.type,
      sourceId: movement.source.id,
      label: movement.label,
      batches: parts,
    })
  }
  await saveShelves(workspace, movement.branchId, shelves)
  for (const [itemId, level] of levels) {
    await tx
      .update(branchStock)
      .set(level)
      .where(
        and(eq(branchStock.branchId, movement.branchId), eq(branchStock.itemId, itemId))
      )
  }
  await tx.insert(stockMovements).values(rows)
  return moved
}

async function applyChange(
  workspace: Workspace,
  level: StockLevel,
  { itemId, type, quantity, cost }: StockChange
): Promise<{ level: StockLevel; cost: Paise }> {
  if (type === "in") return { level: addStock(level, quantity, cost), cost }
  if (quantity > level.quantity) {
    const name = await itemName(workspace, itemId)
    throw new AppError(
      "CONFLICT",
      `Not enough stock of ${name}. This needs ${formatQuantity(quantity)}, and ${formatQuantity(level.quantity)} are there.`
    )
  }
  if (type === "back") {
    const exact = takeStockAtCost(level, quantity, cost)
    if (exact) return { level: exact, cost }
  }
  return takeStock(level, quantity)!
}

async function itemName({ tx }: Workspace, id: string) {
  const [item] = await tx.select({ name: items.name }).from(items).where(eq(items.id, id))
  return item?.name ?? "the item"
}

/** Locks in the order of the item ids, so two sales can never wait for each other. */
export async function lockLevels(
  { tx, access }: Workspace,
  branchId: string,
  itemIds: string[]
): Promise<Map<string, StockLevel>> {
  const ids = [...new Set(itemIds)].sort()
  await tx
    .insert(branchStock)
    .values(
      ids.map((itemId) => ({
        orgId: access.organisation.id,
        branchId,
        itemId,
        quantity: 0,
        value: 0,
      }))
    )
    .onConflictDoNothing()
  const rows = await tx
    .select()
    .from(branchStock)
    .where(and(eq(branchStock.branchId, branchId), inArray(branchStock.itemId, ids)))
    .orderBy(branchStock.itemId)
    .for("update")
  return new Map(rows.map(({ itemId, quantity, value }) => [itemId, { quantity, value }]))
}

/** What there is now, without locking. Good for showing, not for deciding. */
export async function stockNow(
  { tx }: Workspace,
  branchId: string,
  itemIds: string[]
): Promise<Map<string, StockLevel>> {
  if (itemIds.length === 0) return new Map()
  const rows = await tx
    .select()
    .from(branchStock)
    .where(and(eq(branchStock.branchId, branchId), inArray(branchStock.itemId, itemIds)))
  return new Map(rows.map(({ itemId, quantity, value }) => [itemId, { quantity, value }]))
}

const PAGE = 50

/** Everything that happened to one item, newest first. */
export async function listMovements(
  workspace: Workspace,
  itemId: string,
  after: string | null
) {
  const { tx, access } = workspace
  const rows = await tx
    .select({
      id: stockMovements.id,
      date: stockMovements.date,
      branch: branches.name,
      quantity: stockMovements.quantity,
      quantityAfter: stockMovements.quantityAfter,
      sourceType: stockMovements.sourceType,
      sourceId: stockMovements.sourceId,
      label: stockMovements.label,
      batches: stockMovements.batches,
    })
    .from(stockMovements)
    .innerJoin(branches, eq(branches.id, stockMovements.branchId))
    .where(
      and(
        eq(stockMovements.orgId, access.organisation.id),
        eq(stockMovements.itemId, itemId),
        whereAllowed(workspace, "item.view", stockMovements.branchId),
        // The ids grow with time, so they also give the order.
        after ? lt(stockMovements.id, after) : undefined
      )
    )
    .orderBy(desc(stockMovements.id))
    .limit(PAGE + 1)
  const page = rows.slice(0, PAGE)
  return { rows: page, nextCursor: rows.length > PAGE ? page.at(-1)!.id : null }
}

/** For moving goods between branches, some of which the person has no role in. */
export type BranchFacts = {
  id: string
  name: string
  code: string
  stateCode: string
  gstin: string | null
  address: string
  open: boolean
}

export async function listAllBranches({ tx }: Workspace): Promise<BranchFacts[]> {
  const { rows } = await tx.execute<BranchFacts>(sql`
    select id, name, code, state_code as "stateCode", gstin, address, open
    from organisation_branches()`)
  return rows
}
