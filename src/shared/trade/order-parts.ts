import type { Thousandths } from "../money"
import type { DocumentKind } from "./document-kinds"

/** Orders can go out, come in or be billed in several parts. A quote becomes one paper only. */
export const hasParts = (kind: DocumentKind) =>
  kind === "salesOrder" || kind === "purchaseOrder"

type Line = { itemId: string | null; description: string; quantity: Thousandths }

/** The same goods, whoever edited the line since. Something without an item goes by its words. */
const keyOf = ({ itemId, description }: Line) =>
  itemId ?? `text ${description.trim().toLowerCase()}`

/**
 * What of each order line is on no other paper yet. The papers can be edited freely, so they are
 * matched by their goods, from the first line down. More than was ordered leaves nothing open.
 */
export function leftOnLines(order: Line[], done: Line[]): Thousandths[] {
  const taken = new Map<string, Thousandths>()
  for (const line of done)
    taken.set(keyOf(line), (taken.get(keyOf(line)) ?? 0) + line.quantity)
  return order.map((line) => {
    const key = keyOf(line)
    const used = Math.min(taken.get(key) ?? 0, line.quantity)
    taken.set(key, (taken.get(key) ?? 0) - used)
    return line.quantity - used
  })
}
