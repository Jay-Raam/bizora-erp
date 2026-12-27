"use client"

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
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  TransfersDocument,
  type TransfersQuery,
  type TransferStatus,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useTabState } from "@/lib/use-tab-state"
import { useApi } from "@/lib/use-api"
import { formatDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"

type Row = TransfersQuery["transfers"]["rows"][number]

const VIEWS: { value: TransferStatus | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "sent", label: "On the way" },
  { value: "received", label: "Arrived" },
]

const STATUS: Record<TransferStatus, { label: string; className?: string }> = {
  sent: { label: "On the way", className: "bg-accent text-accent-foreground" },
  received: { label: "Arrived", className: "bg-primary/10 text-primary" },
  cancelled: { label: "Cancelled", className: "text-muted-foreground line-through" },
}

export const TransferStatusBadge = ({ status }: { status: TransferStatus }) => (
  <Badge variant="secondary" className={STATUS[status].className}>
    {STATUS[status].label}
  </Badge>
)

export function TransferList() {
  const { at, basePath, can } = useWorkspace()
  const router = useRouter()
  const [view, setView] = useTabState<TransferStatus | "all">("view", "all")
  const list = useRemoteList<"date" | "value">({ id: "date", desc: true })
  const allowed = can("transfer.view")
  const transfers = useApi(
    TransfersDocument,
    { at, status: view === "all" ? null : view, ...list.variables },
    { enabled: allowed, keepPrevious: true }
  )
  if (!allowed) return <NoAccess what="stock" />
  const page = transfers.data?.transfers
  const href = (row: Row) => `${basePath}/stock/transfers/${row.id}`

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Transfers" description="Goods sent from one branch to another">
        {can("transfer.add") && (
          <Button asChild>
            <Link href={`${basePath}/stock/transfers/new`}>
              <PlusIcon /> Send goods
            </Link>
          </Button>
        )}
      </PageHeader>
      {transfers.isError ? (
        <LoadError error={transfers.error} onRetry={() => transfers.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={columns(href)}
          onOpen={(row) => router.push(href(row))}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: transfers.isPending,
            file: {
              name: "Transfers",
              load: async (page) =>
                (
                  await callApi(TransfersDocument, {
                    at,
                    status: view === "all" ? null : view,
                    ...list.variables,
                    ...page,
                  })
                ).transfers,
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
              searchLabel="Search transfers"
              placeholder="Number"
            />
          }
          empty={
            <ListEmpty
              title="No transfers here"
              hint="Send goods, and the other branch says when they have arrived."
            />
          }
          renderCompact={(row) => (
            <Item asChild className="flex-nowrap rounded-none border-0 px-0 py-3">
              <Link href={href(row)}>
                <ItemContent className="min-w-0">
                  <ItemTitle>
                    {row.from} to {row.to}
                  </ItemTitle>
                  <ItemDescription>
                    {row.number}, {formatDate(row.date)}
                  </ItemDescription>
                </ItemContent>
                <ItemContent className="items-end">
                  <TransferStatusBadge status={row.status} />
                </ItemContent>
              </Link>
            </Item>
          )}
        />
      )}
    </div>
  )
}

function columns(href: (row: Row) => string): ListColumn<Row>[] {
  return [
    {
      id: "number",
      label: "Number",
      header: "Number",
      accessorFn: (row) => row.number,
      enableHiding: false,
      enableSorting: false,
      cell: ({ row }) => (
        <Link
          href={href(row.original)}
          className="font-medium underline-offset-4 hover:underline"
          onClick={(event) => event.stopPropagation()}
        >
          {row.original.number}
        </Link>
      ),
    },
    {
      id: "date",
      label: "Sent",
      type: "date",
      header: "Sent",
      accessorFn: (row) => row.date,
      cell: ({ row }) => formatDate(row.original.date),
    },
    {
      id: "from",
      label: "From",
      header: "From",
      accessorFn: (row) => row.from,
      enableSorting: false,
    },
    {
      id: "to",
      label: "To",
      header: "To",
      accessorFn: (row) => row.to,
      enableSorting: false,
    },
    {
      id: "paper",
      label: "Paper",
      header: "Paper",
      accessorFn: (row) => (row.isTaxInvoice ? "Tax invoice" : "Delivery challan"),
      enableSorting: false,
    },
    {
      id: "status",
      label: "Status",
      words: (row) => STATUS[row.status].label,
      header: "Status",
      accessorFn: (row) => row.status,
      enableSorting: false,
      cell: ({ row }) => <TransferStatusBadge status={row.original.status} />,
    },
    {
      id: "value",
      label: "Value",
      type: "money",
      header: "Value",
      align: "right",
      accessorFn: (row) => row.value,
      cell: ({ row }) => formatMoney(row.original.value),
    },
  ]
}
