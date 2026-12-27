"use client"

import { useState } from "react"
import Link from "next/link"
import { PlusIcon } from "lucide-react"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { ListEmpty } from "@/components/common/list-empty"
import { ListToolbar } from "@/components/common/list-toolbar"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  CancelLeaveDocument,
  LeaveListDocument,
  type LeaveListQuery,
  type LeaveView,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useTabState } from "@/lib/use-tab-state"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate } from "@/shared/dates"
import { formatDays } from "@/shared/people/half-days"
import { formatRange, leaveStatusText, LeaveStatusBadge } from "./leave-status"

type Row = LeaveListQuery["leave"]["rows"][number]

const VIEWS: { value: LeaveView; label: string }[] = [
  { value: "all", label: "All" },
  { value: "today", label: "Away today" },
  { value: "approval", label: "Waiting" },
  { value: "approved", label: "Approved" },
]

export function LeaveList() {
  const { at, basePath, can } = useWorkspace()
  const [view, setView] = useTabState<LeaveView>("view", "all")
  const [open, setOpen] = useState<Row | null>(null)
  const list = useRemoteList<"from" | "name">({ id: "from", desc: true })
  const allowed = can("leave.view")
  const leave = useApi(
    LeaveListDocument,
    { at, view, ...list.variables },
    { enabled: allowed, keepPrevious: true }
  )
  if (!allowed) return <NoAccess what="leave" />
  const page = leave.data?.leave

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Leave">
        {can("leave.add") && (
          <Button asChild>
            <Link href={`${basePath}/people/leave/new`}>
              <PlusIcon /> Enter leave
            </Link>
          </Button>
        )}
      </PageHeader>
      {leave.isError ? (
        <LoadError error={leave.error} onRetry={() => leave.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={COLUMNS}
          onOpen={setOpen}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: leave.isPending,
            file: {
              name: "Leave",
              load: async (part) =>
                (
                  await callApi(LeaveListDocument, {
                    at,
                    view,
                    ...list.variables,
                    ...part,
                  })
                ).leave,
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
              searchLabel="Search leave"
              placeholder="Name or kind of leave"
            />
          }
          empty={
            <ListEmpty
              title={view === "today" ? "Everyone is here today" : "No leave here"}
              hint="Employees ask for leave under My work. You can enter it for them too."
            />
          }
          renderCompact={(row) => (
            <Item
              asChild
              className="flex-nowrap rounded-none border-0 px-0 py-3 text-left"
            >
              <Button variant="ghost" className="h-auto" onClick={() => setOpen(row)}>
                <ItemContent className="min-w-0">
                  <ItemTitle>{row.name}</ItemTitle>
                  <ItemDescription className="line-clamp-1">
                    {row.type}, {formatRange(row.from, row.to)}
                  </ItemDescription>
                </ItemContent>
                <LeaveStatusBadge status={row.status} />
              </Button>
            </Item>
          )}
        />
      )}
      {open && <LeaveDetail leave={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

const COLUMNS: ListColumn<Row>[] = [
  {
    id: "name",
    label: "Employee",
    header: "Employee",
    accessorFn: (row) => row.name,
    enableHiding: false,
    cell: ({ row }) => <span className="font-medium">{row.original.name}</span>,
  },
  {
    id: "type",
    label: "Kind",
    header: "Kind",
    accessorFn: (row) => row.type,
    enableSorting: false,
  },
  {
    id: "from",
    label: "First day",
    header: "First day",
    type: "date",
    accessorFn: (row) => row.from,
    cell: ({ row }) => formatDate(row.original.from),
  },
  {
    id: "to",
    label: "Last day",
    header: "Last day",
    type: "date",
    accessorFn: (row) => row.to,
    enableSorting: false,
    cell: ({ row }) => formatDate(row.original.to),
  },
  {
    id: "days",
    label: "Days",
    header: "Days",
    align: "right",
    words: (row) => String(row.halfDays / 2),
    accessorFn: (row) => row.halfDays,
    enableSorting: false,
    cell: ({ row }) => row.original.halfDays / 2,
  },
  {
    id: "status",
    label: "Status",
    header: "Status",
    words: (row) => leaveStatusText(row.status),
    accessorFn: (row) => row.status,
    enableSorting: false,
    cell: ({ row }) => <LeaveStatusBadge status={row.original.status} />,
  },
]

function LeaveDetail({ leave, onClose }: { leave: Row; onClose: () => void }) {
  const { settings, basePath } = useWorkspace()
  const cancel = useChange(CancelLeaveDocument, "Leave cancelled")
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {leave.type} of {leave.name}
          </DialogTitle>
          <DialogDescription>
            {formatRange(leave.from, leave.to)}, {formatDays(leave.halfDays)}.{" "}
            {leave.reason}
          </DialogDescription>
        </DialogHeader>
        <div>
          <LeaveStatusBadge status={leave.status} />
        </div>
        <DialogFooter>
          {leave.status === "approved" && (
            <ConfirmButton
              variant="outline"
              size="default"
              label="Cancel leave"
              title="Cancel this leave?"
              description="The days go back to the balance and count as working days again."
              confirmLabel="Cancel leave"
              disabled={cancel.isPending}
              onConfirm={() =>
                cancel.mutate({ at: settings.at, id: leave.id }, { onSuccess: onClose })
              }
            />
          )}
          <Button asChild>
            <Link href={`${basePath}/people/employees/${leave.employeeId}?show=leave`}>
              Open employee
            </Link>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
