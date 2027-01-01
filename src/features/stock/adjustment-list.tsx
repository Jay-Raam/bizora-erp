"use client"

import Link from "next/link"
import { PlusIcon } from "lucide-react"
import { parseAsString, useQueryState } from "nuqs"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { Facts } from "@/components/common/facts"
import { ListEmpty } from "@/components/common/list-empty"
import { ListToolbar } from "@/components/common/list-toolbar"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { RecordApproval } from "@/features/approvals/record-approval"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AdjustmentDocument,
  AdjustmentsDocument,
  WithdrawAdjustmentDocument,
  type AdjustmentsQuery,
  type AdjustmentStatus,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate } from "@/shared/dates"
import { formatMoney, formatQuantity } from "@/shared/money"

type Row = AdjustmentsQuery["adjustments"]["rows"][number]

const STATUS: Record<AdjustmentStatus, { label: string; className?: string }> = {
  approval: { label: "In approval" },
  posted: { label: "Done", className: "bg-primary/10 text-primary" },
  stopped: { label: "Not approved", className: "text-muted-foreground" },
}

const StatusBadge = ({ status }: { status: AdjustmentStatus }) => (
  <Badge variant="secondary" className={STATUS[status].className}>
    {STATUS[status].label}
  </Badge>
)

export function AdjustmentList() {
  const { at, basePath, can } = useWorkspace()
  const [open, setOpen] = useQueryState("open", parseAsString)
  const list = useRemoteList<"date" | "amount">({ id: "date", desc: true })
  const allowed = can("adjustment.view")
  const adjustments = useApi(
    AdjustmentsDocument,
    { at, ...list.variables },
    { enabled: allowed, keepPrevious: true }
  )
  if (!allowed) return <NoAccess what="stock" />
  const page = adjustments.data?.adjustments

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Stock corrections"
        description="After counting, for damaged or lost goods, and for opening stock"
      >
        {can("adjustment.add") && (
          <Button asChild>
            <Link href={`${basePath}/stock/adjustments/new`}>
              <PlusIcon /> Correct stock
            </Link>
          </Button>
        )}
      </PageHeader>
      {adjustments.isError ? (
        <LoadError error={adjustments.error} onRetry={() => adjustments.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={columns((id) => void setOpen(id))}
          onOpen={(row) => void setOpen(row.id)}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: adjustments.isPending,
            file: {
              name: "Stock corrections",
              load: async (page) =>
                (await callApi(AdjustmentsDocument, { at, ...list.variables, ...page }))
                  .adjustments,
            },
          }}
          toolbar={
            <ListToolbar
              search={list.search}
              onSearch={list.setSearch}
              searchLabel="Search corrections"
              placeholder="Reason or number"
            />
          }
          empty={
            <ListEmpty
              title="No corrections here"
              hint="Use one when the shelf and the app do not agree."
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
                  <ItemTitle>{row.reason}</ItemTitle>
                  <ItemDescription>
                    {formatDate(row.date)}, {row.branch}
                  </ItemDescription>
                </ItemContent>
                <ItemContent className="items-end">
                  <StatusBadge status={row.status} />
                </ItemContent>
              </Button>
            </Item>
          )}
        />
      )}
      {open && <AdjustmentSheet id={open} onClose={() => void setOpen(null)} />}
    </div>
  )
}

function columns(onOpen: (id: string) => void): ListColumn<Row>[] {
  return [
    {
      id: "reason",
      label: "Reason",
      header: "Reason",
      accessorFn: (row) => row.reason,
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
          {row.original.reason}
        </Button>
      ),
    },
    {
      id: "number",
      label: "Number",
      header: "Number",
      accessorFn: (row) => row.number ?? "",
      enableSorting: false,
    },
    {
      id: "date",
      label: "Date",
      type: "date",
      header: "Date",
      accessorFn: (row) => row.date,
      cell: ({ row }) => formatDate(row.original.date),
    },
    {
      id: "branch",
      label: "Branch",
      header: "Branch",
      accessorFn: (row) => row.branch,
      enableSorting: false,
    },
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
      words: (row) => STATUS[row.status].label,
      header: "Status",
      accessorFn: (row) => row.status,
      enableSorting: false,
      cell: ({ row }) => <StatusBadge status={row.original.status} />,
    },
    {
      id: "amount",
      label: "Value",
      type: "money",
      header: "Value",
      align: "right",
      accessorFn: (row) => row.amount,
      cell: ({ row }) => formatMoney(row.original.amount),
    },
  ]
}

function AdjustmentSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { settings } = useWorkspace()
  const { at } = settings
  const query = useApi(AdjustmentDocument, { at, id })
  const withdraw = useChange(WithdrawAdjustmentDocument, "Correction taken back")
  const adjustment = query.data?.adjustment
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="text-lg">
            {adjustment?.reason ?? "Stock correction"}
          </SheetTitle>
          <SheetDescription>
            {adjustment
              ? `${adjustment.number ?? "No number yet"}, ${formatDate(adjustment.date)}`
              : "Loading"}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-4">
          {query.isPending && <Skeleton className="h-48" />}
          {query.isError && (
            <LoadError error={query.error} onRetry={() => query.refetch()} />
          )}
          {adjustment && (
            <>
              <Facts
                className="sm:grid-cols-2"
                facts={[
                  { label: "Status", value: <StatusBadge status={adjustment.status} /> },
                  { label: "Branch", value: adjustment.branch },
                  { label: "Value", value: formatMoney(adjustment.amount) },
                  { label: "Account", value: adjustment.account },
                  { label: "Written by", value: adjustment.createdBy },
                ]}
              />
              <ul className="flex flex-col divide-y border-y text-sm">
                {adjustment.lines.map((line, index) => (
                  <li key={index} className="flex justify-between gap-4 py-3">
                    <span className="font-medium">
                      {line.item}
                      {line.batch && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          Batch {line.batch}
                        </span>
                      )}
                    </span>
                    <span>
                      {line.quantity > 0 ? "+" : "−"}
                      {formatQuantity(Math.abs(line.quantity))} {line.unit}
                    </span>
                  </li>
                ))}
              </ul>
              <RecordApproval kind="adjustment" id={id} />
            </>
          )}
        </div>
        {adjustment?.status === "approval" && settings.can("adjustment.add") && (
          <SheetFooter>
            <Button
              variant="outline"
              disabled={withdraw.isPending}
              onClick={() => withdraw.mutate({ at, id })}
            >
              Take back
            </Button>
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  )
}
