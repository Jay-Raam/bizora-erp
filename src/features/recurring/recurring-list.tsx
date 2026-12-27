"use client"

import Link from "next/link"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { ListEmpty } from "@/components/common/list-empty"
import { ListToolbar } from "@/components/common/list-toolbar"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  RecurringInvoicesDocument,
  type RecurringInvoicesQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useGoTo } from "@/lib/use-go-to"
import { formatDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { EVERY_LABELS } from "@/shared/trade/recurring"

type Row = RecurringInvoicesQuery["recurringInvoices"]["rows"][number]

export function RecurringList() {
  const { at, basePath, branch, can } = useWorkspace()
  const { goTo } = useGoTo()
  const list = useRemoteList<"nextOn" | "contact">({ id: "nextOn", desc: false })
  const allowed = can("invoice.view")
  const query = useApi(
    RecurringInvoicesDocument,
    { at, ...list.variables },
    { enabled: allowed, keepPrevious: true }
  )
  if (!allowed) return <NoAccess what="invoices" />
  const page = query.data?.recurringInvoices
  const hrefOf = (row: Row) => `${basePath}/sales/invoices/${row.sourceId}`

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Repeating invoices"
        description="Each one writes a draft on its day. Set one up from an issued invoice."
      />
      {query.isError ? (
        <LoadError error={query.error} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={columns(hrefOf, !branch)}
          onOpen={(row) => goTo(hrefOf(row))}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: query.isPending,
            file: {
              name: "Repeating invoices",
              load: async (next) =>
                (
                  await callApi(RecurringInvoicesDocument, {
                    at,
                    ...list.variables,
                    ...next,
                  })
                ).recurringInvoices,
            },
          }}
          toolbar={
            <ListToolbar
              search={list.search}
              onSearch={list.setSearch}
              searchLabel="Search repeating invoices"
              placeholder="Name or number"
            />
          }
          empty={
            <ListEmpty
              title="Nothing repeats yet"
              hint="Open an issued invoice and choose Repeat."
            />
          }
          renderCompact={(row) => (
            <Item asChild className="flex-nowrap rounded-none border-0 px-0 py-3">
              <Link href={hrefOf(row)}>
                <ItemContent className="min-w-0">
                  <ItemTitle>{row.contact}</ItemTitle>
                  <ItemDescription className="line-clamp-1">
                    {EVERY_LABELS[row.every]}, next {formatDate(row.nextOn)}
                  </ItemDescription>
                </ItemContent>
                <ItemContent className="items-end gap-1.5">
                  <ItemTitle>{formatMoney(row.total)}</ItemTitle>
                  <State row={row} />
                </ItemContent>
              </Link>
            </Item>
          )}
        />
      )}
    </div>
  )
}

function State({ row }: { row: Row }) {
  if (row.problem) return <Badge variant="destructive">Needs a look</Badge>
  return (
    <Badge variant="secondary" className={row.active ? "bg-primary/10 text-primary" : ""}>
      {row.active ? "Running" : "Stopped"}
    </Badge>
  )
}

function columns(hrefOf: (row: Row) => string, showBranch: boolean): ListColumn<Row>[] {
  const branch: ListColumn<Row> = {
    id: "branch",
    label: "Branch",
    header: "Branch",
    accessorFn: (row) => row.branch,
    enableSorting: false,
  }
  return [
    {
      id: "contact",
      label: "Customer",
      header: "Customer",
      accessorFn: (row) => row.contact,
      enableHiding: false,
      cell: ({ row }) => (
        <Link
          href={hrefOf(row.original)}
          className="font-medium underline-offset-4 hover:underline"
          onClick={(event) => event.stopPropagation()}
        >
          {row.original.contact}
        </Link>
      ),
    },
    {
      id: "number",
      label: "Copy of",
      header: "Copy of",
      accessorFn: (row) => row.number,
      enableSorting: false,
    },
    ...(showBranch ? [branch] : []),
    {
      id: "every",
      label: "How often",
      header: "How often",
      accessorFn: (row) => EVERY_LABELS[row.every],
      enableSorting: false,
    },
    {
      id: "nextOn",
      label: "Next draft",
      header: "Next draft",
      accessorFn: (row) => (row.active ? formatDate(row.nextOn) : "None"),
    },
    {
      id: "total",
      label: "Amount",
      header: "Amount",
      accessorFn: (row) => formatMoney(row.total),
      enableSorting: false,
      align: "right",
    },
    {
      id: "state",
      label: "State",
      header: "State",
      accessorFn: (row) => (row.active ? "Running" : "Stopped"),
      enableSorting: false,
      cell: ({ row }) => <State row={row.original} />,
    },
  ]
}
