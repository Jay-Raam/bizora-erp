"use client"

import { useState } from "react"
import { PlusIcon } from "lucide-react"
import { parseAsString, useQueryState } from "nuqs"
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
import {
  ExpensesDocument,
  type ExpensesQuery,
  type ExpenseView,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useTabState } from "@/lib/use-tab-state"
import { formatDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { RecordExpenseDialog } from "./expense-form"
import { ExpenseSheet } from "./expense-sheet"
import { ExpenseStatusBadge } from "./expense-status"

type Row = ExpensesQuery["expenses"]["rows"][number]

const VIEWS: { value: ExpenseView; label: string }[] = [
  { value: "all", label: "All" },
  { value: "approval", label: "In approval" },
  { value: "approved", label: "To pay" },
  { value: "paid", label: "Paid" },
]

export function ExpenseList() {
  const { at, branch, can } = useWorkspace()
  const [open, setOpen] = useQueryState("open", parseAsString)
  const [view, setView] = useTabState<ExpenseView>("view", "all")
  const [adding, setAdding] = useState(false)
  const list = useRemoteList<"date" | "amount">({ id: "date", desc: true })
  const allowed = can("expense.view")
  const query = useApi(
    ExpensesDocument,
    { at, view, ...list.variables },
    { enabled: allowed, keepPrevious: true }
  )
  if (!allowed) return <NoAccess what="expenses" />
  const page = query.data?.expenses

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Expenses"
        description="Money spent without a bill, and claims of employees."
      >
        {can("expense.add") && (
          <Button onClick={() => setAdding(true)}>
            <PlusIcon /> Record an expense
          </Button>
        )}
      </PageHeader>
      {query.isError ? (
        <LoadError error={query.error} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={columns(!branch, (id) => void setOpen(id))}
          onOpen={(row) => void setOpen(row.id)}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: query.isPending,
            file: {
              name: "Expenses",
              load: async (next) =>
                (
                  await callApi(ExpensesDocument, {
                    at,
                    view,
                    ...list.variables,
                    ...next,
                  })
                ).expenses,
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
              searchLabel="Search expenses"
              placeholder="Details or name"
            />
          }
          empty={
            <ListEmpty
              title="No expenses here"
              hint="Record one with the button above. Employees claim from My work."
            />
          }
          renderCompact={(row) => (
            <Item
              asChild
              className="flex-nowrap rounded-none border-0 px-0 py-3 text-left"
            >
              <Button
                variant="ghost"
                className="h-auto whitespace-normal"
                onClick={() => void setOpen(row.id)}
              >
                <ItemContent className="min-w-0">
                  <ItemTitle>{row.description}</ItemTitle>
                  <ItemDescription className="line-clamp-1">
                    {row.category}, {formatDate(row.date)}
                  </ItemDescription>
                </ItemContent>
                <ItemContent className="items-end gap-1.5">
                  <ItemTitle>{formatMoney(row.amount)}</ItemTitle>
                  <ExpenseStatusBadge status={row.status} />
                </ItemContent>
              </Button>
            </Item>
          )}
        />
      )}
      {open && <ExpenseSheet id={open} onClose={() => void setOpen(null)} />}
      {adding && <RecordExpenseDialog onClose={() => setAdding(false)} />}
    </div>
  )
}

function columns(showBranch: boolean, onOpen: (id: string) => void): ListColumn<Row>[] {
  const branch: ListColumn<Row> = {
    id: "branch",
    label: "Branch",
    header: "Branch",
    accessorFn: (row) => row.branch,
    enableSorting: false,
  }
  return [
    {
      id: "description",
      label: "Details",
      header: "Details",
      accessorFn: (row) => row.description,
      enableHiding: false,
      enableSorting: false,
      cell: ({ row }) => (
        <Button
          variant="link"
          className="h-auto p-0 font-medium text-foreground"
          onClick={(event) => {
            event.stopPropagation()
            onOpen(row.original.id)
          }}
        >
          {row.original.description}
        </Button>
      ),
    },
    {
      id: "category",
      label: "For",
      header: "For",
      accessorFn: (row) => row.category,
      enableSorting: false,
    },
    {
      id: "payee",
      label: "Name",
      header: "Name",
      accessorFn: (row) => row.payee,
      enableSorting: false,
    },
    ...(showBranch ? [branch] : []),
    {
      id: "date",
      label: "Date",
      header: "Date",
      accessorFn: (row) => formatDate(row.date),
    },
    {
      id: "amount",
      label: "Amount",
      header: "Amount",
      accessorFn: (row) => formatMoney(row.amount),
      align: "right",
    },
    {
      id: "status",
      label: "State",
      header: "State",
      accessorFn: (row) => row.status,
      enableSorting: false,
      cell: ({ row }) => <ExpenseStatusBadge status={row.original.status} />,
    },
  ]
}
