"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { ListEmpty } from "@/components/common/list-empty"
import { ListToolbar } from "@/components/common/list-toolbar"
import { LoadError } from "@/components/common/load-error"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import {
  OrganisationRequestsDocument,
  type OrganisationRequestsQuery,
  type RequestStatus,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useTabState } from "@/lib/use-tab-state"
import { stateName } from "@/shared/india"
import { formatMoment } from "@/shared/moments"
import { STATUS_WORDS, StatusBadge } from "./request-badge"

type Row = OrganisationRequestsQuery["organisationRequests"]["rows"][number]

const VIEWS = [
  { value: "pending", label: STATUS_WORDS.pending },
  { value: "approved", label: STATUS_WORDS.approved },
  { value: "rejected", label: STATUS_WORDS.rejected },
  { value: "all", label: "All" },
] as const
type View = (typeof VIEWS)[number]["value"]

const COLUMNS: ListColumn<Row>[] = [
  {
    id: "company",
    label: "Organisation",
    header: "Organisation",
    accessorFn: (row) => row.company,
    enableHiding: false,
    cell: ({ row: { original: row } }) => (
      // A link too, so that it can be reached without a mouse.
      <Link
        href={`/admin/requests/${row.id}`}
        className="font-medium"
        onClick={(event) => event.stopPropagation()}
      >
        {row.company}
      </Link>
    ),
  },
  {
    id: "contact",
    label: "Asked by",
    header: "Asked by",
    accessorFn: (row) => row.contactName,
    enableSorting: false,
  },
  { id: "email", label: "Email", header: "Email", accessorFn: (row) => row.email },
  {
    id: "place",
    label: "Place",
    header: "Place",
    accessorFn: (row) => `${row.city}, ${stateName(row.stateCode)}`,
    enableSorting: false,
  },
  {
    id: "createdAt",
    label: "Asked on",
    header: "Asked on",
    accessorFn: (row) => row.createdAt,
    cell: ({ row }) => formatMoment(row.original.createdAt),
  },
  {
    id: "status",
    label: "Status",
    header: "Status",
    accessorFn: (row) => row.status,
    enableSorting: false,
    cell: ({ row }) => <StatusBadge status={row.original.status} />,
  },
]

export function RequestList() {
  const router = useRouter()
  const [view, setView] = useTabState<View>("view", "pending")
  const list = useRemoteList<"createdAt" | "company" | "email">({
    id: "createdAt",
    desc: true,
  })
  const status: RequestStatus | null = view === "all" ? null : view
  const query = useQuery({
    queryKey: ["requests", view, list.variables],
    queryFn: () => callApi(OrganisationRequestsDocument, { status, ...list.variables }),
    placeholderData: keepPreviousData,
  })
  const page = query.data?.organisationRequests

  return (
    <div className="flex flex-col gap-6" data-wide>
      <PageHeader
        title="Organisation requests"
        description="Companies that asked to use the app"
      >
        <Badge variant="secondary" asChild>
          <Link href="/organisations">My organisations</Link>
        </Badge>
      </PageHeader>
      {query.isError ? (
        <LoadError error={query.error} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={COLUMNS}
          onOpen={(row) => router.push(`/admin/requests/${row.id}`)}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: query.isPending,
          }}
          toolbar={
            <ListToolbar
              views={[...VIEWS]}
              view={view}
              onView={(next) => {
                setView(next)
                list.goToStart()
              }}
              search={list.search}
              onSearch={list.setSearch}
              searchLabel="Search requests"
              placeholder="Name or email"
            />
          }
          empty={
            <ListEmpty
              title="No requests here"
              hint="New ones show up as soon as they are sent."
            />
          }
          renderCompact={(row) => (
            <Item asChild className="px-1 py-3">
              <Link href={`/admin/requests/${row.id}`}>
                <ItemContent>
                  <ItemTitle>
                    {row.company} <StatusBadge status={row.status} />
                  </ItemTitle>
                  <ItemDescription>
                    {row.contactName}, {row.email}
                  </ItemDescription>
                </ItemContent>
              </Link>
            </Item>
          )}
        />
      )}
    </div>
  )
}
