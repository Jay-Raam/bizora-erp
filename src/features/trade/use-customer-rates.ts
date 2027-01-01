"use client"

import { useFormContext } from "react-hook-form"
import { toast } from "sonner"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { CustomerRatesDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { parseRupees, toRupeesText } from "@/shared/money"
import type { DocumentFormInput } from "@/shared/trade/document.schema"

const sayFailed = () =>
  toast.error("Could not load the rates of this customer. Check them before you issue.")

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
    return new Map(customerRates.map(({ itemId, rate }) => [itemId, rate]))
  }

  /** For an item that was picked just now. Its normal rate stands there until this is done. */
  async function suggestRate(index: number, itemId: string) {
    const normal = getValues(`lines.${index}.rate`)
    try {
      // Another customer may be picked while this loads, so it asks again until it fits.
      for (;;) {
        const contactId = getValues("contact")?.id
        if (!contactId) return
        const rate = (await load(contactId, [itemId])).get(itemId)
        if (getValues("contact")?.id !== contactId) continue
        const line = getValues(`lines.${index}`)
        if (rate !== undefined && line?.item?.id === itemId && line.rate === normal)
          setValue(`lines.${index}.rate`, toRupeesText(rate))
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
        const rate = line.type === "item" && line.item ? now.get(line.item.id) : undefined
        if (
          rate !== undefined &&
          parseRupees(line.rate || "0") === old.get(line.item!.id)
        )
          setValue(`lines.${index}.rate`, toRupeesText(rate))
      })
      return true
    } catch {
      sayFailed()
      return false
    }
  }

  return { suggestRate, followCustomer }
}
