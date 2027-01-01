"use client"

import { useState } from "react"
import { BackLink } from "@/components/common/back-link"
import { ConfirmButton } from "@/components/common/confirm-button"
import { Facts } from "@/components/common/facts"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { RecordHistory } from "@/features/history/record-history"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AssetDocument,
  UndoAssetRunDocument,
  type AssetQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { financialYear, formatDate } from "@/shared/dates"
import { formatRate } from "@/shared/gst"
import { formatMoney } from "@/shared/money"
import { AssetSheet } from "./asset-sheet"
import { LEAVING_LABELS, LeavingDialog } from "./leaving-dialog"

type Asset = AssetQuery["asset"]

export function AssetPage({ id }: { id: string }) {
  const { settings, basePath, can } = useWorkspace()
  const allowed = can("asset.view")
  const query = useApi(AssetDocument, { at: settings.at, id }, { enabled: allowed })
  if (!allowed) return <NoAccess what="fixed assets" />
  if (query.isPending) return <Skeleton className="h-96" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const { asset } = query.data

  return (
    <div className="flex flex-col gap-8">
      <div>
        <BackLink href={`${basePath}/accounting/assets`}>Fixed assets</BackLink>
        <PageHeader
          title={asset.name}
          description={[asset.number, asset.branch].filter(Boolean).join(", ")}
        >
          {asset.goneOn && <Badge variant="secondary">No longer in use</Badge>}
        </PageHeader>
      </div>
      {!asset.goneOn && (
        <div>
          <p className="text-sm text-muted-foreground">Worth now, in the books</p>
          <p className="mt-1 text-4xl font-semibold tracking-tight">
            {formatMoney(asset.cost - asset.writtenOff)}
          </p>
        </div>
      )}
      <Actions asset={asset} />
      <Facts className="lg:grid-cols-4" facts={factsOf(asset)} />
      {asset.years.length > 0 && <Years asset={asset} />}
      {asset.bookings.length > 0 && <Bookings asset={asset} />}
      <RecordHistory entityType="asset" entityId={asset.id} />
    </div>
  )
}

function factsOf(asset: Asset) {
  const left = asset.goneOn
    ? [
        { label: "Left on", value: formatDate(asset.goneOn) },
        { label: "How", value: asset.goneHow && LEAVING_LABELS[asset.goneHow] },
        {
          label: "Price",
          value: asset.gonePrice ? formatMoney(asset.gonePrice) : "None",
        },
      ]
    : []
  return [
    { label: "Cost", value: formatMoney(asset.cost) },
    { label: "Written off", value: formatMoney(asset.writtenOff) },
    { label: "In use since", value: formatDate(asset.usedFrom) },
    {
      label: "Loses value",
      value: asset.rate
        ? `${formatRate(asset.rate)} a year of what is left`
        : `The same each year, for ${(asset.lifeMonths ?? 0) / 12} years`,
    },
    { label: "Worth at the end", value: formatMoney(asset.residual) },
    { label: "Account", value: asset.account },
    {
      label: "Written off before Bizora",
      value:
        asset.opening > 0 && asset.openingOn
          ? `${formatMoney(asset.opening)} until ${formatDate(asset.openingOn)}`
          : null,
    },
    { label: "Note", value: asset.note },
    ...left,
  ]
}

function Actions({ asset }: { asset: Asset }) {
  const { settings, branches } = useWorkspace()
  const [open, setOpen] = useState<"edit" | "leave" | null>(null)
  const undo = useChange(UndoAssetRunDocument, "Back in use")
  const slug = branches.find((entry) => entry.id === asset.branchId)?.slug
  const may = (right: "asset.edit" | "asset.delete") =>
    slug !== undefined && settings.can(right, slug)
  const last = asset.bookings.find((booking) => booking.leaving && !booking.undone)
  return (
    <div className="flex flex-wrap gap-2 empty:hidden">
      {!asset.goneOn && may("asset.edit") && (
        <>
          <Button onClick={() => setOpen("edit")}>Edit</Button>
          <Button variant="outline" onClick={() => setOpen("leave")}>
            Sell or throw away
          </Button>
        </>
      )}
      {last && may("asset.delete") && (
        <ConfirmButton
          variant="outline"
          size="default"
          label="Bring it back"
          title={`Bring ${asset.name} back?`}
          description="For one that was taken out by mistake. An opposite entry goes into the books."
          confirmLabel="Bring it back"
          onConfirm={() => undo.mutate({ at: settings.at, id: last.runId })}
        />
      )}
      {open === "edit" && <AssetSheet asset={asset} onClose={() => setOpen(null)} />}
      {open === "leave" && <LeavingDialog asset={asset} onClose={() => setOpen(null)} />}
    </div>
  )
}

/** The plan, year by year. */
function Years({ asset }: { asset: Asset }) {
  return (
    <section className="max-w-3xl">
      <h2 className="mb-2 text-lg font-semibold tracking-tight">Year by year</h2>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Financial year</TableHead>
            <TableHead className="text-right">Written off</TableHead>
            <TableHead className="text-right">Worth after it</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {asset.years.map((year) => (
            <TableRow key={year.to}>
              <TableCell>20{financialYear(year.to)}</TableCell>
              <TableCell className="text-right">{formatMoney(year.amount)}</TableCell>
              <TableCell className="text-right">{formatMoney(year.left)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  )
}

function Bookings({ asset }: { asset: Asset }) {
  return (
    <section className="max-w-3xl">
      <h2 className="mb-2 text-lg font-semibold tracking-tight">In the books</h2>
      <ul className="divide-y border-y">
        {asset.bookings.map((booking) => (
          <li key={booking.runId} className="flex items-center gap-3 py-2.5 text-sm">
            <span className="min-w-0 flex-1 font-medium">
              {booking.leaving ? "Left on" : "Until"} {formatDate(booking.through)}
            </span>
            <span className="font-semibold">{formatMoney(booking.amount)}</span>
            {booking.undone && <Badge variant="secondary">Undone</Badge>}
          </li>
        ))}
      </ul>
    </section>
  )
}
