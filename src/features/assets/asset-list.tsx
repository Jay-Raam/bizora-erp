"use client"

import { PlusIcon } from "lucide-react"
import Link from "next/link"
import { useState } from "react"
import { ConfirmButton } from "@/components/common/confirm-button"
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
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AssetsDocument,
  AssetsOverviewDocument,
  UndoAssetRunDocument,
  type AssetsOverviewQuery,
  type AssetsQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { useTabState } from "@/lib/use-tab-state"
import { formatDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { AssetSheet } from "./asset-sheet"
import { DepreciationDialog } from "./depreciation-dialog"

type Row = AssetsQuery["assets"]["rows"][number]
type Overview = AssetsOverviewQuery["assetsOverview"]

const VIEWS = [
  { value: "used" as const, label: "In use" },
  { value: "gone" as const, label: "Sold or thrown away" },
]

export function AssetList() {
  const { at, can, basePath, branch } = useWorkspace()
  const { goTo } = useGoTo()
  const [open, setOpen] = useState<"asset" | "depreciation" | null>(null)
  const [view, setView] = useTabState<"used" | "gone">("view", "used")
  const list = useRemoteList<"name" | "usedFrom" | "cost">({ id: "name", desc: false })
  const allowed = can("asset.view")
  const gone = view === "gone"
  const query = useApi(
    AssetsDocument,
    { at, gone, ...list.variables },
    { enabled: allowed, keepPrevious: true }
  )
  const overview = useApi(AssetsOverviewDocument, { at }, { enabled: allowed })
  if (!allowed) return <NoAccess what="fixed assets" />
  const page = query.data?.assets
  const totals = overview.data?.assetsOverview
  const hrefOf = (row: Row) => `${basePath}/accounting/assets/${row.id}`

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Fixed assets"
        description="Machines, computers, vehicles and other things you use for years."
      >
        {can("asset.edit") && (
          <Button variant="outline" onClick={() => setOpen("depreciation")}>
            Book depreciation
          </Button>
        )}
        {can("asset.add") && (
          <Button onClick={() => setOpen("asset")}>
            <PlusIcon /> Add asset
          </Button>
        )}
      </PageHeader>
      {totals && totals.count > 0 && (
        <Facts
          facts={[
            { label: "Worth now", value: formatMoney(totals.cost - totals.writtenOff) },
            { label: "Cost", value: formatMoney(totals.cost) },
            { label: "Written off", value: formatMoney(totals.writtenOff) },
          ]}
        />
      )}
      {query.isError ? (
        <LoadError error={query.error} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={columns(hrefOf, !branch, gone)}
          onOpen={(row) => goTo(hrefOf(row))}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: query.isPending,
            file: {
              name: "Fixed assets",
              load: async (next) =>
                (await callApi(AssetsDocument, { at, gone, ...list.variables, ...next }))
                  .assets,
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
              searchLabel="Search fixed assets"
              placeholder="Name or number"
            />
          }
          empty={
            <ListEmpty
              title={gone ? "Nothing has left yet" : "No assets here"}
              hint={
                gone
                  ? "Open an asset to sell it or throw it away."
                  : "Write the bill for it first, then add it here."
              }
            />
          }
          renderCompact={(row) => (
            <Item asChild className="flex-nowrap rounded-none border-0 px-0 py-3">
              <Link href={hrefOf(row)}>
                <ItemContent className="min-w-0">
                  <ItemTitle>{row.name}</ItemTitle>
                  <ItemDescription className="line-clamp-1">
                    {row.goneOn
                      ? `Left on ${formatDate(row.goneOn)}`
                      : `Since ${formatDate(row.usedFrom)}`}
                  </ItemDescription>
                </ItemContent>
                <ItemContent className="items-end">
                  <ItemTitle>
                    {formatMoney(gone ? row.cost : row.cost - row.writtenOff)}
                  </ItemTitle>
                </ItemContent>
              </Link>
            </Item>
          )}
        />
      )}
      {totals && totals.runs.length > 0 && <Runs runs={totals.runs} />}
      {open === "asset" && <AssetSheet asset={null} onClose={() => setOpen(null)} />}
      {open === "depreciation" && <DepreciationDialog onClose={() => setOpen(null)} />}
    </div>
  )
}

/** What was booked, with a way back. */
function Runs({ runs }: { runs: Overview["runs"] }) {
  const { settings, branch, branches } = useWorkspace()
  const undo = useChange(UndoAssetRunDocument, "Depreciation undone")
  const slugOf = (id: string) => branches.find((entry) => entry.id === id)?.slug
  return (
    <section className="max-w-3xl">
      <h2 className="mb-2 text-lg font-semibold tracking-tight">Booked depreciation</h2>
      <ul className="divide-y border-y">
        {runs.map((run) => {
          const slug = slugOf(run.branchId)
          return (
            <li key={run.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">Until {formatDate(run.through)}</p>
                <p className="truncate text-sm text-muted-foreground">
                  {!branch && `${run.branch}, `}
                  {run.assets} {run.assets === 1 ? "asset" : "assets"}
                </p>
              </div>
              <p className="text-sm font-semibold">{formatMoney(run.amount)}</p>
              {run.undone && <Badge variant="secondary">Undone</Badge>}
              {!run.undone && slug && settings.can("asset.delete", slug) && (
                <ConfirmButton
                  label="Undo"
                  title={`Undo the depreciation until ${formatDate(run.through)}?`}
                  description="An opposite entry goes into the books. The next booking brings the same amount again."
                  confirmLabel="Undo depreciation"
                  onConfirm={() => undo.mutate({ at: settings.at, id: run.id })}
                />
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function columns(
  hrefOf: (row: Row) => string,
  showBranch: boolean,
  gone: boolean
): ListColumn<Row>[] {
  const branch: ListColumn<Row> = {
    id: "branch",
    label: "Branch",
    header: "Branch",
    accessorFn: (row) => row.branch,
    enableSorting: false,
  }
  const left: ListColumn<Row> = {
    id: "goneOn",
    label: "Left on",
    header: "Left on",
    accessorFn: (row) => (row.goneOn ? formatDate(row.goneOn) : ""),
    enableSorting: false,
  }
  const money = (
    id: string,
    label: string,
    amount: (row: Row) => number,
    enableSorting = false
  ): ListColumn<Row> => ({
    id,
    label,
    header: label,
    accessorFn: (row) => formatMoney(amount(row)),
    enableSorting,
    align: "right",
  })
  return [
    {
      id: "name",
      label: "Name",
      header: "Name",
      accessorFn: (row) => row.name,
      enableHiding: false,
      cell: ({ row }) => (
        <Link
          href={hrefOf(row.original)}
          className="font-medium underline-offset-4 hover:underline"
          onClick={(event) => event.stopPropagation()}
        >
          {row.original.name}
        </Link>
      ),
    },
    {
      id: "number",
      label: "Number",
      header: "Number",
      accessorFn: (row) => row.number,
      enableSorting: false,
    },
    ...(showBranch ? [branch] : []),
    {
      id: "usedFrom",
      label: "In use since",
      header: "In use since",
      accessorFn: (row) => formatDate(row.usedFrom),
    },
    ...(gone ? [left] : []),
    money("cost", "Cost", (row) => row.cost, true),
    money("writtenOff", "Written off", (row) => row.writtenOff),
    ...(gone ? [] : [money("value", "Worth now", (row) => row.cost - row.writtenOff)]),
  ]
}
