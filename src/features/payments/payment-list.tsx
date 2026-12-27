"use client"

import Link from "next/link"
import { PlusIcon } from "lucide-react"
import { parseAsString, useQueryState } from "nuqs"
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
import { PAYMENTS } from "@/features/trade/kinds"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  PaymentsDocument,
  type PaymentsQuery,
  type PaymentStatus,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useTabState } from "@/lib/use-tab-state"
import { useApi } from "@/lib/use-api"
import { formatDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { PARTY, type Side } from "@/shared/trade/document-kinds"
import { PaymentSheet } from "./payment-sheet"

type Row = PaymentsQuery["payments"]["rows"][number]

const VIEWS = [
  { value: "all" as const, label: "All" },
  { value: "advances" as const, label: "Not used yet" },
]

const STATUS: Record<PaymentStatus, { label: string; className?: string }> = {
  approval: { label: "In approval" },
  posted: { label: "Recorded", className: "bg-primary/10 text-primary" },
  stopped: { label: "Not approved", className: "text-muted-foreground" },
  cancelled: { label: "Cancelled", className: "text-muted-foreground line-through" },
}

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  return (
    <Badge variant="secondary" className={STATUS[status].className}>
      {STATUS[status].label}
    </Badge>
  )
}

export function PaymentList({ side }: { side: Side }) {
  const { at, basePath, branch, can } = useWorkspace()
  const { kind, plural, path } = PAYMENTS[side]
  // In the address, so a link from an invoice or an approval opens the right one.
  const [open, setOpen] = useQueryState("open", parseAsString)
  const [view, setView] = useTabState<"all" | "advances">("view", "all")
  const list = useRemoteList<"date" | "amount" | "contact">({ id: "date", desc: true })
  const allowed = can(`${PAYMENTS[side].page}.view`)
  const payments = useApi(
    PaymentsDocument,
    { at, kind, advances: view === "advances", ...list.variables },
    { enabled: allowed, keepPrevious: true }
  )
  if (!allowed) return <NoAccess what={plural.toLowerCase()} />
  const page = payments.data?.payments

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={plural}
        description={
          side === "sales" ? "Money received from customers" : "Money paid to vendors"
        }
      >
        {can(`${PAYMENTS[side].page}.add`) && (
          <Button asChild>
            <Link href={`${basePath}${path}/new`}>
              <PlusIcon />{" "}
              {side === "sales" ? "Record money received" : "Record a payment"}
            </Link>
          </Button>
        )}
      </PageHeader>
      {payments.isError ? (
        <LoadError error={payments.error} onRetry={() => payments.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={columns(side, !branch, (id) => void setOpen(id))}
          onOpen={(row) => void setOpen(row.id)}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: payments.isPending,
            file: {
              name: plural,
              load: async (page) =>
                (
                  await callApi(PaymentsDocument, {
                    at,
                    kind,
                    advances: view === "advances",
                    ...list.variables,
                    ...page,
                  })
                ).payments,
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
              searchLabel={`Search ${plural.toLowerCase()}`}
              placeholder="Name, number or reference"
            />
          }
          empty={
            <ListEmpty
              title={`No ${plural.toLowerCase()} here`}
              hint="Record one from an open invoice or bill, or with the button above."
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
                  <ItemTitle>{row.contact}</ItemTitle>
                  <ItemDescription className="line-clamp-1">
                    {row.number ?? "No number yet"}, {formatDate(row.date)}
                  </ItemDescription>
                </ItemContent>
                <ItemContent className="items-end gap-1.5">
                  <ItemTitle>{formatMoney(row.amount)}</ItemTitle>
                  <PaymentStatusBadge status={row.status} />
                </ItemContent>
              </Button>
            </Item>
          )}
        />
      )}
      {open && <PaymentSheet side={side} id={open} onClose={() => void setOpen(null)} />}
    </div>
  )
}

function columns(
  side: Side,
  showBranch: boolean,
  onOpen: (id: string) => void
): ListColumn<Row>[] {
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
      label: PARTY[side].one,
      header: PARTY[side].one,
      accessorFn: (row) => row.contact,
      enableHiding: false,
      // A real button, so the payment also opens from the keyboard.
      cell: ({ row }) => (
        <Button
          variant="link"
          className="h-auto p-0 font-medium text-foreground"
          onClick={(event) => {
            event.stopPropagation()
            onOpen(row.original.id)
          }}
        >
          {row.original.contact}
        </Button>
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
      id: "date",
      label: "Date",
      type: "date",
      header: "Date",
      accessorFn: (row) => row.date,
      cell: ({ row }) => formatDate(row.original.date),
    },
    {
      id: "account",
      label: "Account",
      header: "Account",
      accessorFn: (row) => row.account,
      enableSorting: false,
    },
    {
      id: "reference",
      label: "Reference",
      header: "Reference",
      accessorFn: (row) => row.reference,
      enableSorting: false,
    },
    {
      id: "status",
      label: "Status",
      words: (row) => STATUS[row.status].label,
      header: "Status",
      accessorFn: (row) => row.status,
      enableSorting: false,
      cell: ({ row }) => <PaymentStatusBadge status={row.original.status} />,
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
