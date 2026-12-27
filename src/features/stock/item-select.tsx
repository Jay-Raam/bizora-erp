"use client"

import { useDeferredValue, useState } from "react"
import { RecordSelect } from "@/components/common/record-select"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ItemsDocument, type ItemsQuery } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { todayInIndia } from "@/shared/dates"
import { formatQuantity } from "@/shared/money"
import type { PickedRecord } from "@/shared/trade/document.schema"

export type ItemRow = ItemsQuery["items"]["rows"][number]

/** Shows the stock of the given branch, because that is where the goods come from. */
export function ItemSelect({
  id,
  branchSlug,
  onlyStock = false,
  value,
  onChange,
  invalid,
}: {
  id: string
  branchSlug: string | null
  onlyStock?: boolean
  value: PickedRecord | null
  onChange: (item: ItemRow | null) => void
  invalid: boolean
}) {
  const { settings } = useWorkspace()
  const [search, setSearch] = useState("")
  const typed = useDeferredValue(search.trim())
  const items = useApi(
    ItemsDocument,
    {
      at: { ...settings.at, branch: branchSlug },
      on: todayInIndia(),
      first: 20,
      search: typed || null,
    },
    { keepPrevious: true }
  )
  const rows = items.data?.items.rows ?? []
  return (
    <RecordSelect
      id={id}
      value={value}
      rows={onlyStock ? rows.filter((item) => item.tracksStock) : rows}
      loading={items.isFetching}
      onSearch={setSearch}
      onChange={onChange}
      detail={(item) =>
        item.tracksStock ? `${formatQuantity(item.stock)} ${item.unit}` : "Not counted"
      }
      placeholder="Search items"
      emptyText="No item with that name. Add one under Stock."
      invalid={invalid}
    />
  )
}
