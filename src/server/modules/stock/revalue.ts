import "server-only"
import { and, eq } from "drizzle-orm"
import type { IsoDate } from "@/shared/dates"
import { shareOf, type Paise, type Thousandths } from "@/shared/money"
import { branchStock, stockMovements } from "../../db/schema"
import type { Workspace } from "../access/workspace"
import { lockLevels } from "./stock.service"
import type { StockLevel } from "./stock.rules"

/**
 * Changes what goods on the shelf are worth, without moving any. Like the stock service, it
 * writes a movement for each change, and the caller posts the same value to Inventory.
 */

type About = {
  branchId: string
  date: IsoDate
  source: { type: string; id: string }
  label: string
}

async function change<Change extends { itemId: string }, Result>(
  workspace: Workspace,
  about: About,
  changes: Change[],
  decide: (level: StockLevel, change: Change) => { by: Paise; result: Result }
): Promise<Result[]> {
  const { tx, access } = workspace
  const orgId = access.organisation.id
  const levels = await lockLevels(
    workspace,
    about.branchId,
    changes.map((one) => one.itemId)
  )
  const rows: (typeof stockMovements.$inferInsert)[] = []
  const results = changes.map((one) => {
    const level = levels.get(one.itemId)!
    const { by, result } = decide(level, one)
    const after = { ...level, value: level.value + by }
    levels.set(one.itemId, after)
    if (by !== 0)
      rows.push({
        orgId,
        branchId: about.branchId,
        itemId: one.itemId,
        date: about.date,
        quantity: 0,
        value: by,
        quantityAfter: after.quantity,
        valueAfter: after.value,
        sourceType: about.source.type,
        sourceId: about.source.id,
        label: about.label,
      })
    return result
  })
  for (const [itemId, { value }] of levels)
    await tx
      .update(branchStock)
      .set({ value })
      .where(
        and(eq(branchStock.branchId, about.branchId), eq(branchStock.itemId, itemId))
      )
  if (rows.length > 0) await tx.insert(stockMovements).values(rows)
  return results
}

/**
 * Goods that came turn out to have cost more. Only the part for the pieces that are still there
 * goes into the stock. The rest was sold already, and is for the caller.
 */
export function addToCost(
  workspace: Workspace,
  about: About,
  changes: { itemId: string; pieces: Thousandths; amount: Paise }[]
): Promise<{ toStock: Paise; pieces: Thousandths }[]> {
  // The same item on two lines must not count the same pieces twice.
  const counted = new Map<string, Thousandths>()
  return change(workspace, about, changes, (level, { itemId, pieces, amount }) => {
    const before = counted.get(itemId) ?? 0
    const there = Math.min(Math.max(level.quantity - before, 0), pieces)
    counted.set(itemId, before + there)
    const toStock = shareOf(amount, there, pieces)
    return { by: toStock, result: { toStock, pieces: there } }
  })
}

/** Takes it back from the pieces that are still there, and returns how much that was. */
export function takeFromCost(
  workspace: Workspace,
  about: About,
  changes: { itemId: string; toStock: Paise; pieces: Thousandths }[]
): Promise<Paise[]> {
  const counted = new Map<string, Thousandths>()
  return change(workspace, about, changes, (level, { itemId, toStock, pieces }) => {
    if (pieces === 0) return { by: 0, result: 0 }
    const before = counted.get(itemId) ?? 0
    const there = Math.min(Math.max(level.quantity - before, 0), pieces)
    counted.set(itemId, before + there)
    const back = Math.min(shareOf(toStock, there, pieces), level.value)
    return { by: -back, result: back }
  })
}
