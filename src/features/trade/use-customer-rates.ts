"use client"

import { useFormContext } from "react-hook-form"
import { toast } from "sonner"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { CustomerRatesDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { parseRupees, toRupeesText } from "@/shared/money"
import type { DocumentFormInput } from "@/shared/trade/document.schema"
import { rateOfPack } from "@/shared/trade/units"

const sayFailed = () =>
  toast.error("Could not load the rates of this customer. Check them before you issue.")

/** The rate for one of this unit: a piece, or a box of them. */
const rateIn = (
  unit: string | undefined,
  { rate, packSize }: { rate: number; packSize?: number | null }
) => (unit && packSize ? rateOfPack(rate, packSize) : rate)

/** Fills in the rates of the customer's price list, and never touches a rate that was typed. */
export function useCustomerRates() {
  const { settings } = useWorkspace()
  const { getValues, setValue } = useFormContext<DocumentFormInput>()

  async function load(contactId: string | null, itemIds: string[]) {
    const { customerRates } = await callApi(CustomerRatesDocument, {
      at: settings.at,
      contactId,
      itemIds,
    })
    return new Map(customerRates.map(({ itemId, ...known }) => [itemId, known]))
  }

  /** For an item that was picked just now. Its normal rate stands there until this is done. */
  async function suggestRate(index: number, itemId: string) {
    const normal = getValues(`lines.${index}.rate`)
    try {
      // Another customer may be picked while this loads, so it asks again until it fits.
      for (;;) {
        const contactId = getValues("contact")?.id
        if (!contactId) return
        const known = (await load(contactId, [itemId])).get(itemId)
        if (getValues("contact")?.id !== contactId) continue
        const line = getValues(`lines.${index}`)
        // It may have become a line in boxes meanwhile.
        const before =
          known &&
          toRupeesText(rateIn(line?.unit, { ...known, rate: parseRupees(normal) ?? 0 }))
        if (known && line?.item?.id === itemId && line.rate === before)
          setValue(`lines.${index}.rate`, toRupeesText(rateIn(line.unit, known)))
        return
      }
    } catch {
      sayFailed()
    }
  }

  /** For another customer: the lines that still have the rate of the one before get the new one. */
  async function followCustomer(
    before: string | null,
    after: string | null
  ): Promise<boolean> {
    const itemIds = [
      ...new Set(getValues("lines").flatMap((line) => line.item?.id ?? [])),
    ]
    if (itemIds.length === 0 || before === after) return true
    try {
      const [old, now] = await Promise.all([load(before, itemIds), load(after, itemIds)])
      if ((getValues("contact")?.id ?? null) !== after) return false
      getValues("lines").forEach((line, index) => {
        const id = line.type === "item" ? line.item?.id : undefined
        const [was, is] = id ? [old.get(id), now.get(id)] : []
        if (was && is && parseRupees(line.rate || "0") === rateIn(line.unit, was))
          setValue(`lines.${index}.rate`, toRupeesText(rateIn(line.unit, is)))
      })
      return true
    } catch {
      sayFailed()
      return false
    }
  }

  return { suggestRate, followCustomer }
}
