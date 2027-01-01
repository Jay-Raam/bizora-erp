"use client"

import Link from "next/link"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { ListEmpty } from "@/components/common/list-empty"
import { ListToolbar } from "@/components/common/list-toolbar"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { BatchesDocument, type BatchesQuery } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useGoTo } from "@/lib/use-go-to"
import { useTabState } from "@/lib/use-tab-state"
import { addDays, formatDate, todayInIndia } from "@/shared/dates"
import { formatQuantity } from "@/shared/money"
import { isExpired } from "@/shared/trade/batch"

type Row = BatchesQuery["batches"]["rows"][number]

const VIEWS = [
  { value: "all" as const, label: "All" },
  { value: "soon" as const, label: "Expire in 90 days" },
  { value: "expired" as const, label: "Expired" },
]
const EMPTY = {
  all: {
    title: "No batches here",
    hint: "Open an item, press Edit and switch its batches on.",
  },
  soon: {
    title: "Nothing expires soon",
    hint: "Goods show up here 90 days before they expire.",
  },
  expired: {
    title: "Nothing has expired",
    hint: "Expired goods show up here, so that you can throw them away.",
  },
}

export function BatchList() {
  const { at, can, basePath, branch } = useWorkspace()
  const { goTo } = useGoTo()
  const [view, setView] = useTabState<"all" | "soon" | "expired">("view", "all")
  const list = useRemoteList<"expiresOn" | "item">({ id: "expiresOn", desc: false })
  const allowed = can("item.view")
  const query = useApi(
    BatchesDocument,
    { at, view, ...list.variables },
    { enabled: allowed, keepPrevious: true }
  )
  if (!allowed) return <NoAccess what="stock" />
  const page = query.data?.batches
  const hrefOf = (row: Row) => `${basePath}/stock/items/${row.itemId}`

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Batches"
        description={
          branch
            ? `On the shelves in ${branch.name}, what expires first on top`
            : "On the shelves of all your branches, what expires first on top"
        }
      />
      {query.isError ? (
        <LoadError error={query.error} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={columns(hrefOf)}
          onOpen={(row) => goTo(hrefOf(row))}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: query.isPending,
            file: {
              name: "Batches",
              load: async (next) =>
                (await callApi(BatchesDocument, { at, view, ...list.variables, ...next }))
                  .batches,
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
              searchLabel="Search batches"
              placeholder="Item or batch number"
            />
          }
          empty={<ListEmpty {...EMPTY[view]} />}
          renderCompact={(row) => (
            <Item asChild className="flex-nowrap rounded-none border-0 px-0 py-3">
              <Link href={hrefOf(row)}>
                <ItemContent className="min-w-0">
                  <ItemTitle>{row.item}</ItemTitle>
                  <ItemDescription className="line-clamp-1">{row.number}</ItemDescription>
                </ItemContent>
                <ItemContent className="items-end">
                  <ItemTitle>
                    {formatQuantity(row.stock)} {row.unit}
                  </ItemTitle>
                  <Expiry expiresOn={row.expiresOn} />
                </ItemContent>
              </Link>
            </Item>
          )}
        />
      )}
    </div>
  )
}

/** Red once it is over, and amber in its last 90 days. */
export function Expiry({ expiresOn }: { expiresOn: string | null | undefined }) {
  if (!expiresOn) return <span className="text-sm text-muted-foreground">No date</span>
  const today = todayInIndia()
  if (isExpired(expiresOn, today))
    return (
      <span className="text-sm font-medium text-destructive">
        Expired {formatDate(expiresOn)}
      </span>
    )
  const isSoon = expiresOn <= addDays(today, 90)
  return (
    <span className={isSoon ? "text-sm font-medium text-due" : "text-sm"}>
      {formatDate(expiresOn)}
    </span>
  )
}

const columns = (hrefOf: (row: Row) => string): ListColumn<Row>[] => [
  {
    id: "item",
    label: "Item",
    header: "Item",
    accessorFn: (row) => row.item,
    enableHiding: false,
    cell: ({ row }) => (
      <Link
        href={hrefOf(row.original)}
        className="font-medium underline-offset-4 hover:underline"
        onClick={(event) => event.stopPropagation()}
      >
        {row.original.item}
      </Link>
    ),
  },
  {
    id: "number",
    label: "Batch",
    header: "Batch",
    accessorFn: (row) => row.number,
    enableSorting: false,
  },
  {
    id: "expiresOn",
    label: "Expires on",
    header: "Expires on",
    accessorFn: (row) => (row.expiresOn ? formatDate(row.expiresOn) : ""),
    cell: ({ row }) => <Expiry expiresOn={row.original.expiresOn} />,
  },
  {
    id: "stock",
    label: "Stock",
    header: "Stock",
    align: "right",
    accessorFn: (row) => `${formatQuantity(row.stock)} ${row.unit}`,
    enableSorting: false,
  },
]
