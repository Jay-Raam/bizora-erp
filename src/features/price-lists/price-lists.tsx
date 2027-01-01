"use client"

import { useState } from "react"
import Link from "next/link"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { PriceListsDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { describeChange } from "@/shared/trade/price-list.schema"
import { PriceListDialog } from "./price-list-dialog"

const count = (number: number, one: string, many: string) =>
  `${number} ${number === 1 ? one : many}`

export function PriceLists() {
  const { settings, basePath, can, canEverywhere } = useWorkspace()
  const [adding, setAdding] = useState(false)
  const allowed = can("item.view")
  const query = useApi(
    PriceListsDocument,
    { at: settings.at, withClosed: true },
    { enabled: allowed }
  )
  if (!allowed) return <NoAccess what="price lists" />
  const lists = query.data?.priceLists ?? []

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        title="Price lists"
        description="Other rates for some customers, such as wholesale."
      >
        {canEverywhere("item.edit") && (
          <Button onClick={() => setAdding(true)}>New price list</Button>
        )}
      </PageHeader>
      {query.isPending && <Skeleton className="h-40" />}
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      {query.data && lists.length === 0 && (
        <ListEmpty
          title="Everybody pays the normal rates"
          hint="Make a price list, then choose it on a customer."
        />
      )}
      {lists.length > 0 && (
        <ul className="divide-y border-y">
          {lists.map((list) => (
            <li key={list.id}>
              <Item asChild className="flex-nowrap rounded-none border-0 px-0 py-3">
                <Link href={`${basePath}/stock/price-lists/${list.id}`}>
                  <ItemContent className="min-w-0">
                    <ItemTitle>
                      {list.name}
                      {list.closed && <Badge variant="secondary">Closed</Badge>}
                    </ItemTitle>
                    <ItemDescription>
                      {describeChange(list.change)}
                      {list.ownRates > 0 &&
                        `, ${count(list.ownRates, "item", "items")} with a rate of its own`}
                    </ItemDescription>
                  </ItemContent>
                  <ItemContent className="items-end">
                    <ItemTitle>
                      {count(list.customers, "customer", "customers")}
                    </ItemTitle>
                  </ItemContent>
                </Link>
              </Item>
            </li>
          ))}
        </ul>
      )}
      {adding && <PriceListDialog list={null} onClose={() => setAdding(false)} />}
    </div>
  )
}
