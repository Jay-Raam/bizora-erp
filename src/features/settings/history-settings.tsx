"use client"

import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { SearchIcon, ShieldCheckIcon } from "lucide-react"
import { toast } from "sonner"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Button } from "@/components/ui/button"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  HistoryDocument,
  HistoryProblemDocument,
  type HistoryQuery,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { formatMoment } from "@/shared/moments"
import { actionText } from "@/features/history/history-text"
import { WhatHappened } from "@/features/history/what-happened"

type Entry = HistoryQuery["history"]["rows"][number]

/** What happened as one line of text, for a file. */
const describeEntry = ({ action, label, changes }: Entry) =>
  [
    `${actionText(action)}: ${label}`,
    ...changes.map(
      ({ field, before, after }) =>
        `${field}: ${before ?? "empty"} to ${after ?? "empty"}`
    ),
  ].join(". ")

const COLUMNS: ListColumn<Entry>[] = [
  {
    id: "when",
    label: "When",
    header: "When",
    accessorFn: (entry) => entry.at,
    words: (entry) => formatMoment(entry.at),
    enableHiding: false,
    cell: ({ row }) => formatMoment(row.original.at),
  },
  {
    id: "person",
    label: "Who",
    header: "Who",
    accessorFn: (entry) => entry.person,
    enableHiding: false,
  },
  {
    id: "role",
    label: "Role",
    header: "Role",
    accessorFn: (entry) => entry.role ?? "",
    enableSorting: false,
  },
  {
    id: "action",
    label: "What",
    header: "What",
    accessorFn: (entry) => entry.action,
    words: describeEntry,
    enableHiding: false,
    cell: ({ row }) => <WhatHappened entry={row.original} />,
  },
  {
    id: "branch",
    label: "Branch",
    header: "Branch",
    accessorFn: (entry) => entry.branch ?? "",
    enableSorting: false,
  },
  {
    id: "address",
    label: "IP address",
    header: "IP address",
    accessorFn: (entry) => entry.ip ?? "",
    enableSorting: false,
  },
]

export function HistorySettings() {
  const { at, can } = useWorkspace().settings
  const list = useRemoteList<"when" | "person" | "action">({ id: "when", desc: true })
  const allowed = can("history.view")
  // Hidden columns are not asked for, so the server does not send them.
  const variables = {
    ...list.variables,
    withRole: list.isVisible("role"),
    withBranch: list.isVisible("branch"),
    withAddress: list.isVisible("address"),
  }
  const history = useQuery({
    queryKey: ["history", at, variables],
    queryFn: () => callApi(HistoryDocument, { at, ...variables }),
    placeholderData: keepPreviousData,
    enabled: allowed,
  })
  if (!allowed) return <NoAccess what="the history" />

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="History"
        description="Every change, who made it, and what it was before"
      >
        <CheckHistoryButton />
      </PageHeader>
      {history.isError ? (
        <LoadError error={history.error} onRetry={() => history.refetch()} />
      ) : (
        <DataTable
          rows={history.data?.history.rows ?? []}
          columns={COLUMNS}
          remote={{
            list,
            total: history.data?.history.total ?? 0,
            nextCursor: history.data?.history.nextCursor ?? null,
            loading: history.isPending,
            file: {
              name: "History",
              load: async (page) =>
                (await callApi(HistoryDocument, { at, ...variables, ...page })).history,
            },
          }}
          toolbar={
            <InputGroup className="w-full md:mr-auto md:w-72">
              <InputGroupInput
                type="search"
                aria-label="Search history"
                placeholder="Person, branch or role"
                value={list.search}
                onChange={(event) => list.setSearch(event.target.value)}
              />
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
            </InputGroup>
          }
          empty={
            <Empty className="border">
              <EmptyHeader>
                <EmptyTitle>Nothing in the history matches</EmptyTitle>
              </EmptyHeader>
            </Empty>
          }
          renderCompact={(entry) => (
            <div className="flex flex-col gap-1 py-3 text-sm">
              <WhatHappened entry={entry} />
              <p className="text-muted-foreground">
                {entry.person}, {formatMoment(entry.at)}
              </p>
            </div>
          )}
        />
      )}
    </div>
  )
}

function CheckHistoryButton() {
  const { settings, canEverywhere } = useWorkspace()
  const check = useQuery({
    queryKey: ["history-problem", settings.at],
    queryFn: () => callApi(HistoryProblemDocument, { at: settings.at }),
    enabled: false,
  })
  if (!canEverywhere("history.view")) return null

  async function run() {
    const { data, error } = await check.refetch()
    if (error) toast.error(messageOf(error))
    else if (data?.historyProblem == null)
      toast.success("The history is intact. Nothing was changed or removed.")
    else
      toast.error(
        `Entry ${data.historyProblem} was changed or removed outside the app. Tell your auditor.`,
        // Too important to vanish by itself.
        { duration: Infinity, closeButton: true }
      )
  }
  return (
    <Button variant="outline" disabled={check.isFetching} onClick={run}>
      <ShieldCheckIcon /> Check for tampering
    </Button>
  )
}
