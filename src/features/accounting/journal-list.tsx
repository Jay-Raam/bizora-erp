"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { PlusIcon, SearchIcon } from "lucide-react"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { ViewTab } from "@/components/common/view-tab"
import { Tabs, TabsList } from "@/components/ui/tabs"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  JournalsDocument,
  type JournalsQuery,
  type JournalStatus,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useTabState } from "@/lib/use-tab-state"
import { useApi } from "@/lib/use-api"
import { formatDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { JournalStatusBadge, journalStatusText } from "./journal-status"

type Row = JournalsQuery["journals"]["rows"][number]

const VIEWS: { value: JournalStatus | "all"; label: string }[] = [
  { value: "all", label: "All" },
  { value: "draft", label: "Drafts" },
  { value: "approval", label: "In approval" },
  { value: "posted", label: "Posted" },
]

function columns(basePath: string, showBranch: boolean): ListColumn<Row>[] {
  const branch: ListColumn<Row> = {
    id: "branch",
    label: "Branch",
    header: "Branch",
    accessorFn: (row) => row.branch,
    enableSorting: false,
  }
  return [
    {
      id: "date",
      label: "Date",
      type: "date",
      header: "Date",
      accessorFn: (row) => row.date,
      enableHiding: false,
      cell: ({ row }) => formatDate(row.original.date),
    },
    {
      id: "memo",
      label: "What for",
      header: "What for",
      accessorFn: (row) => row.memo,
      enableHiding: false,
      cell: ({ row }) => (
        <Link
          href={`${basePath}/accounting/journals/${row.original.id}`}
          className="line-clamp-1 max-w-sm font-medium whitespace-normal underline-offset-4 hover:underline"
          onClick={(event) => event.stopPropagation()}
        >
          {row.original.memo}
        </Link>
      ),
    },
    {
      id: "number",
      label: "Number",
      header: "Number",
      accessorFn: (row) => row.number ?? "",
      enableSorting: false,
      cell: ({ row }) =>
        row.original.number ?? <span className="text-muted-foreground">None yet</span>,
    },
    ...(showBranch ? [branch] : []),
    {
      id: "by",
      label: "Written by",
      header: "Written by",
      accessorFn: (row) => row.createdBy,
      enableSorting: false,
    },
    {
      id: "status",
      label: "Status",
      words: (row) => journalStatusText(row.status),
      header: "Status",
      accessorFn: (row) => row.status,
      enableSorting: false,
      cell: ({ row }) => <JournalStatusBadge status={row.original.status} />,
    },
    {
      id: "amount",
      label: "Amount",
      type: "money",
      header: "Amount",
      align: "right",
      accessorFn: (row) => row.amount,
      cell: ({ row }) => formatMoney(row.original.amount),
    },
  ]
}

export function JournalList() {
  const { at, basePath, branch, can } = useWorkspace()
  const router = useRouter()
  const [view, setView] = useTabState<JournalStatus | "all">("view", "all")
  const list = useRemoteList<"date" | "amount" | "memo">({ id: "date", desc: true })
  const allowed = can("journal.view")
  const journals = useApi(
    JournalsDocument,
    { at, ...list.variables, status: view === "all" ? null : view },
    { enabled: allowed, keepPrevious: true }
  )
  if (!allowed) return <NoAccess what="accounting" />
  const page = journals.data?.journals

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Journals"
        description="Entries written by hand, such as rent, depreciation or corrections"
      >
        {can("journal.add") && (
          <Button asChild>
            <Link href={`${basePath}/accounting/journals/new`}>
              <PlusIcon /> New journal
            </Link>
          </Button>
        )}
      </PageHeader>
      {journals.isError ? (
        <LoadError error={journals.error} onRetry={() => journals.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={columns(basePath, !branch)}
          onOpen={(row) => router.push(`${basePath}/accounting/journals/${row.id}`)}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: journals.isPending,
            file: {
              name: "Journals",
              load: async (page) =>
                (
                  await callApi(JournalsDocument, {
                    at,
                    status: view === "all" ? null : view,
                    ...list.variables,
                    ...page,
                  })
                ).journals,
            },
          }}
          toolbar={
            <>
              <Tabs
                value={view}
                onValueChange={(value) => {
                  setView(value as JournalStatus | "all")
                  list.goToStart()
                }}
              >
                <TabsList>
                  {VIEWS.map((option) => (
                    <ViewTab key={option.value} value={option.value}>
                      {option.label}
                    </ViewTab>
                  ))}
                </TabsList>
              </Tabs>
              <InputGroup className="w-full md:ml-auto md:w-64">
                <InputGroupInput
                  type="search"
                  aria-label="Search journals"
                  placeholder="What for, or number"
                  value={list.search}
                  onChange={(event) => list.setSearch(event.target.value)}
                />
                <InputGroupAddon>
                  <SearchIcon />
                </InputGroupAddon>
              </InputGroup>
            </>
          }
          empty={
            <Empty className="border">
              <EmptyHeader>
                <EmptyTitle>No journals here</EmptyTitle>
                <EmptyDescription>
                  Write one for costs or corrections that no other screen covers.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          }
          renderCompact={(row) => (
            <Item asChild className="flex-nowrap rounded-none border-0 px-0 py-3">
              <Link href={`${basePath}/accounting/journals/${row.id}`}>
                <ItemContent className="min-w-0">
                  <ItemTitle>{row.memo}</ItemTitle>
                  <ItemDescription className="line-clamp-1">
                    {formatDate(row.date)}
                    {row.number && `, ${row.number}`}
                  </ItemDescription>
                </ItemContent>
                <ItemContent className="items-end gap-1.5">
                  <ItemTitle>{formatMoney(row.amount)}</ItemTitle>
                  <JournalStatusBadge status={row.status} />
                </ItemContent>
              </Link>
            </Item>
          )}
        />
      )}
    </div>
  )
}
