import "server-only"
import { and, asc, eq, inArray, notInArray } from "drizzle-orm"
import type { Thousandths } from "@/shared/money"
import { leftOnLines } from "@/shared/trade/order-parts"
import { ONE, piecesOf } from "@/shared/trade/units"
import { documentLines, documents, type DocumentStatus } from "../../db/schema"
import type { Workspace } from "../access/workspace"

/** Papers that count: a draft already holds its goods, so that two people do not send them twice. */
const NOT_LIVE: DocumentStatus[] = ["cancelled", "discarded"]
const NOT_ISSUED: DocumentStatus[] = [...NOT_LIVE, "draft", "approval"]

/** In pieces, and in the unit of the line, where a part of a box is rounded. */
type Left = { pieces: Thousandths; quantity: Thousandths }

const inPieces = <Line extends { quantity: number; perUnit: number }>(line: Line) => ({
  ...line,
  quantity: piecesOf(line),
})

/** What is left of each line of these orders, by the id of the line. */
export async function leftOnOrders(
  { tx, access }: Workspace,
  orderIds: string[],
  /** Count only what was really sent, received or billed. */
  onlyIssued = false
): Promise<Map<string, Left>> {
  if (orderIds.length === 0) return new Map()
  const orgId = access.organisation.id
  const fields = {
    itemId: documentLines.itemId,
    description: documentLines.description,
    quantity: documentLines.quantity,
    perUnit: documentLines.perUnit,
  }
  const ordered = await tx
    .select({ ...fields, id: documentLines.id, orderId: documentLines.documentId })
    .from(documentLines)
    .where(
      and(eq(documentLines.orgId, orgId), inArray(documentLines.documentId, orderIds))
    )
    .orderBy(asc(documentLines.documentId), asc(documentLines.lineNumber))
  const done = await tx
    .select({ ...fields, orderId: documents.sourceId })
    .from(documentLines)
    .innerJoin(documents, eq(documents.id, documentLines.documentId))
    .where(
      and(
        eq(documents.orgId, orgId),
        inArray(documents.sourceId, orderIds),
        notInArray(documents.status, onlyIssued ? NOT_ISSUED : NOT_LIVE)
      )
    )
  return new Map(
    orderIds.flatMap((orderId) => {
      const lines = ordered.filter((line) => line.orderId === orderId)
      // In pieces, because an order in boxes can go out in pieces.
      const left = leftOnLines(
        lines.map(inPieces),
        done.filter((line) => line.orderId === orderId).map(inPieces)
      )
      return lines.map((line, index): [string, Left] => [
        line.id,
        {
          pieces: left[index],
          quantity:
            left[index] === piecesOf(line)
              ? line.quantity
              : Math.round((left[index] * ONE) / line.perUnit),
        },
      ])
    })
  )
}

/** True when everything ordered was sent, received or billed. */
export const isOrderDone = async (workspace: Workspace, orderId: string) =>
  [...(await leftOnOrders(workspace, [orderId], true)).values()].every(
    (left) => left.pieces === 0
  )
