import { formatQuantity, parseQuantity } from "@/shared/money"
import type { PickedRecord } from "@/shared/trade/document.schema"
import type { ItemRow } from "./item-select"

type Line = { item: PickedRecord | null; quantity: string }

/** Where a scanned item goes on a stock paper: one more of it, an empty line, or a new one. */
export function scanInto(
  lines: Line[],
  item: ItemRow
): { says: string; index: number; line?: { item: PickedRecord; quantity: string } } {
  if (!item.tracksStock)
    return { says: `${item.name} is not counted in stock.`, index: -1 }
  const there = lines.findIndex((line) => line.item?.id === item.id)
  const empty = lines.findIndex((line) => !line.item)
  const quantity = formatQuantity(
    there >= 0 ? (parseQuantity(lines[there].quantity) ?? 0) + 1_000 : 1_000
  )
  return {
    says: `${item.name}: ${quantity} ${item.unit}`,
    index: there >= 0 ? there : empty >= 0 ? empty : lines.length,
    line: { item: { id: item.id, name: item.name }, quantity },
  }
}
