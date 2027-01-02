import "server-only"
import { and, eq, isNotNull } from "drizzle-orm"
import type { IsoDate } from "@/shared/dates"
import type { Paise } from "@/shared/money"
import { counterSales } from "../../db/schema"
import type { Workspace } from "../access/workspace"
import { postEntry, reverseEntry, systemAccount } from "../ledger/ledger.service"

/** The paise between the invoice and the cash in the drawer. Above zero, more came in. */
export async function postRounding(
  workspace: Workspace,
  {
    saleId,
    branchId,
    date,
    accountId,
    more,
    memo,
  }: {
    saleId: string
    branchId: string
    date: IsoDate
    accountId: string
    more: Paise
    memo: string
  }
): Promise<string | null> {
  if (more === 0) return null
  const rounding = await systemAccount(workspace, "rounding")
  const [debit, credit] = more > 0 ? [accountId, rounding] : [rounding, accountId]
  const entry = await postEntry(workspace, {
    branchId,
    date,
    memo,
    series: "RD",
    source: { type: "counterRounding", id: saleId },
    lines: [
      { accountId: debit, debit: Math.abs(more), credit: 0, note: "" },
      { accountId: credit, debit: 0, credit: Math.abs(more), note: "" },
    ],
  })
  return entry.id
}

/** Goes back together with the payment of its sale, wherever that is cancelled. */
export async function undoRounding(
  workspace: Workspace,
  paymentId: string,
  date: IsoDate
) {
  const [sale] = await workspace.tx
    .select({ id: counterSales.id, entryId: counterSales.roundingEntryId })
    .from(counterSales)
    .where(
      and(eq(counterSales.paymentId, paymentId), isNotNull(counterSales.roundingEntryId))
    )
  if (!sale) return
  await reverseEntry(workspace, sale.entryId!, {
    date,
    memo: "Cancelled: rounding at the counter",
    source: { type: "counterRounding", id: sale.id },
  })
}
