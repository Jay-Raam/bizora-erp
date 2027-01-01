"use no memo"
import "server-only"
import { todayInIndia } from "@/shared/dates"
import { formatMoney, percentOf } from "@/shared/money"
import type { LabelValues } from "@/shared/trade/barcode"
import { AppError } from "../../errors"
import { LabelPages, type Label } from "../../pdf/labels"
import { renderPdf } from "../../pdf/render"
import type { Workspace } from "../access/workspace"
import { getItem } from "./items.service"

type Asked = Pick<LabelValues, "itemId" | "withPrice">

export async function prepareLabel(
  workspace: Workspace,
  { itemId, withPrice }: Asked
): Promise<{ label: Label; from: string }> {
  const item = await getItem(workspace, itemId)
  if (!item.barcode)
    throw new AppError("INVALID", "This item has no barcode yet. Add one first.")
  const today = todayInIndia()
  const gst = item.gstRates.find((entry) => entry.startsOn <= today)?.rate ?? 0
  return {
    from: workspace.access.organisation.name,
    label: {
      name: item.name,
      code: item.barcode,
      // What the customer pays, because that is what people read on a shelf.
      price: withPrice
        ? `${formatMoney(item.saleRate + percentOf(item.saleRate, gst))} with GST`
        : null,
    },
  }
}

export const drawLabels = async (
  { label, from }: Awaited<ReturnType<typeof prepareLabel>>,
  { count, paper }: Pick<LabelValues, "count" | "paper">
) => ({
  name: `Labels ${label.name}.pdf`.replace(/[\\/:*?"<>|]/g, "-"),
  content: await renderPdf(
    { title: `Labels for ${label.name}`, author: from },
    <LabelPages label={label} count={count} paper={paper} />
  ),
})
