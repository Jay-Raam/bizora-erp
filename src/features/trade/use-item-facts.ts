"use client"

import { useWatch } from "react-hook-form"
import type { ItemRow } from "@/features/stock/item-select"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ItemsDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { todayInIndia } from "@/shared/dates"
import type { DocumentFormInput } from "@/shared/trade/document.schema"

const isDay = (text: string) => /^20\d\d-\d\d-\d\d$/.test(text)

/** The items on the form with their stock in this branch, and their GST rate on this date. */
export function useItemFacts(): Map<string, ItemRow> {
  const { settings, branches } = useWorkspace()
  const [lines, date, branchId] = useWatch<
    DocumentFormInput,
    ["lines", "date", "branchId"]
  >({ name: ["lines", "date", "branchId"] })
  const ids = [
    ...new Set(lines.flatMap((line) => (line.type === "item" && line.item?.id) || [])),
  ].sort()
  const slug = branches.find((branch) => branch.id === branchId)?.slug ?? null
  const items = useApi(
    ItemsDocument,
    {
      at: { ...settings.at, branch: slug },
      on: isDay(date) ? date : todayInIndia(),
      ids,
      first: 100,
    },
    // The old answers are for the same items, so they are right until the new ones come.
    { enabled: ids.length > 0, keepPrevious: true }
  )
  return new Map((items.data?.items.rows ?? []).map((item) => [item.id, item]))
}
