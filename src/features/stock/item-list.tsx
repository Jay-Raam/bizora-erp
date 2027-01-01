"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { PlusIcon } from "lucide-react"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { ListEmpty } from "@/components/common/list-empty"
import { ListToolbar } from "@/components/common/list-toolbar"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Button } from "@/components/ui/button"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ItemsDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useTabState } from "@/lib/use-tab-state"
import { useApi } from "@/lib/use-api"
import { todayInIndia } from "@/shared/dates"
import { formatRate } from "@/shared/gst"
import { formatMoney, formatQuantity } from "@/shared/money"
import type { ItemRow } from "./item-select"
import { ItemSheet } from "./item-sheet"

const VIEWS = [
  { value: "open" as const, label: "In use" },
  { value: "low" as const, label: "Order again" },
  { value: "closed" as const, label: "Closed" },
]
type View = (typeof VIEWS)[number]["value"]

export function ItemList() {
  const { at, basePath, branch, can } = useWorkspace()
  const router = useRouter()
  const [adding, setAdding] = useState(false)
  const [view, setView] = useTabState<View>("view", "open")
  const list = useRemoteList<"name" | "code" | "stock">({ id: "name", desc: false })
  const allowed = can("item.view")
  const items = useApi(
    ItemsDocument,
    {
      at,
      on: todayInIndia(),
      closed: view === "closed",
      low: view === "low",
      ...list.variables,
    },
    { enabled: allowed, keepPrevious: true }
  )
  if (!allowed) return <NoAccess what="stock" />
  const page = items.data?.items
  const href = (row: ItemRow) => `${basePath}/stock/items/${row.id}`

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Items"
        description={
          branch ? `Stock in ${branch.name}` : "Stock of all your branches together"
        }
      >
        {can("item.add") && (
          <Button onClick={() => setAdding(true)}>
            <PlusIcon /> Add item
          </Button>
        )}
      </PageHeader>
      {items.isError ? (
        <LoadError error={items.error} onRetry={() => items.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={columns(href, can("bill.view"))}
          onOpen={(row) => router.push(href(row))}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: items.isPending,
            file: {
              name: "Items",
              load: async (page) =>
                (
                  await callApi(ItemsDocument, {
                    at,
                    on: todayInIndia(),
                    closed: view === "closed",
                    low: view === "low",
                    ...list.variables,
                    ...page,
                  })
                ).items,
            },
          }}
          toolbar={
            <ListToolbar
              views={VIEWS}
              view={view}
              onView={(next) => {
                setView(next)
                list.goToStart()
              }}
              search={list.search}
              onSearch={list.setSearch}
              searchLabel="Search items"
              placeholder="Name, code, HSN or barcode"
            />
          }
          empty={
            <ListEmpty
              title={view === "low" ? "Nothing to order again" : "No items here"}
              hint={
                view === "low"
                  ? "Items show up here when their stock reaches the level you set."
                  : "Add what you sell and buy. Each branch has its own list."
              }
            />
          }
          renderCompact={(row) => (
            <Item asChild className="flex-nowrap rounded-none border-0 px-0 py-3">
              <Link href={href(row)}>
                <ItemContent className="min-w-0">
                  <ItemTitle>{row.name}</ItemTitle>
                  <ItemDescription>{formatMoney(row.saleRate)}</ItemDescription>
                </ItemContent>
                <ItemContent className="items-end">
                  <Stock item={row} />
                </ItemContent>
              </Link>
            </Item>
          )}
        />
      )}
      {adding && <ItemSheet item={null} onClose={() => setAdding(false)} />}
    </div>
  )
}

/** Amber when it is time to order again. */
function Stock({ item }: { item: ItemRow }) {
  if (!item.tracksStock) return <span className="text-muted-foreground">Not counted</span>
  const isLow = item.reorderLevel > 0 && item.stock <= item.reorderLevel
  return (
    <span className={isLow ? "font-medium text-due" : undefined}>
      {formatQuantity(item.stock)} {item.unit}
    </span>
  )
}

function columns(
  href: (row: ItemRow) => string,
  showsCost: boolean
): ListColumn<ItemRow>[] {
  const value: ListColumn<ItemRow> = {
    id: "value",
    label: "Stock value",
    type: "money",
    header: "Stock value",
    align: "right",
    accessorFn: (row) => row.value ?? 0,
    enableSorting: false,
    cell: ({ row }) => formatMoney(row.original.value ?? 0),
  }
  return [
    {
      id: "name",
      label: "Item",
      header: "Item",
      accessorFn: (row) => row.name,
      enableHiding: false,
      cell: ({ row }) => (
        <Link
          href={href(row.original)}
          className="font-medium underline-offset-4 hover:underline"
          onClick={(event) => event.stopPropagation()}
        >
          {row.original.name}
        </Link>
      ),
    },
    { id: "code", label: "Code", header: "Code", accessorFn: (row) => row.code },
    {
      id: "hsn",
      label: "HSN or SAC",
      header: "HSN",
      accessorFn: (row) => row.hsn,
      enableSorting: false,
    },
    {
      id: "barcode",
      label: "Barcode",
      header: "Barcode",
      accessorFn: (row) => row.barcode,
      enableSorting: false,
    },
    {
      id: "gst",
      label: "GST",
      type: "percent",
      header: "GST",
      accessorFn: (row) => row.gstRate,
      enableSorting: false,
      cell: ({ row }) => formatRate(row.original.gstRate),
    },
    {
      id: "rate",
      label: "Selling rate",
      type: "money",
      header: "Selling rate",
      align: "right",
      accessorFn: (row) => row.saleRate,
      enableSorting: false,
      cell: ({ row }) => formatMoney(row.original.saleRate),
    },
    {
      id: "stock",
      label: "Stock",
      type: "quantity",
      header: "Stock",
      align: "right",
      accessorFn: (row) => row.stock,
      cell: ({ row }) => <Stock item={row.original} />,
    },
    ...(showsCost ? [value] : []),
  ]
}
