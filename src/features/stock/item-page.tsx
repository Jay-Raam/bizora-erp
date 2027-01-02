"use client"

import { useState } from "react"
import Link from "next/link"
import { BackLink } from "@/components/common/back-link"
import { ConfirmButton } from "@/components/common/confirm-button"
import { Facts } from "@/components/common/facts"
import { ListEmpty } from "@/components/common/list-empty"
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
  ItemDocument,
  SetItemClosedDocument,
  StockMovementsDocument,
  type ItemQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate } from "@/shared/dates"
import { formatRate } from "@/shared/gst"
import { formatMoney, formatQuantity, sum } from "@/shared/money"
import { DOCUMENT_KINDS, type DocumentKind } from "@/shared/trade/document-kinds"
import { inPacks } from "@/shared/trade/units"
import { ItemBatches } from "./item-batches"
import { ItemSheet } from "./item-sheet"
import { LabelsDialog } from "./labels-dialog"

type StockItem = ItemQuery["item"]

export function ItemPage({ id }: { id: string }) {
  const { at, can, basePath } = useWorkspace()
  const allowed = can("item.view")
  const query = useApi(ItemDocument, { at, id }, { enabled: allowed })
  if (!allowed) return <NoAccess what="stock" />
  if (query.isPending) return <Skeleton className="h-96 max-w-5xl" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const { item } = query.data
  const stock = sum(item.branches.map((branch) => branch.quantity))

  return (
    <div className="flex max-w-5xl flex-col gap-8">
      <div>
        <BackLink href={`${basePath}/stock/items`}>Items</BackLink>
        <PageHeader title={item.name} description={item.code}>
          {item.closed && <Badge variant="secondary">Closed</Badge>}
        </PageHeader>
      </div>
      {item.tracksStock && (
        <div>
          <p className="text-sm text-muted-foreground">In stock</p>
          <p className="mt-1 text-4xl font-semibold tracking-tight">
            {formatQuantity(stock)} {item.unit}
          </p>
          {inPacks(stock, item) && (
            <p className="mt-1 text-sm text-muted-foreground">{inPacks(stock, item)}</p>
          )}
        </div>
      )}
      <Actions item={item} hasStock={stock > 0} />
      <Facts
        className="lg:grid-cols-4"
        facts={[
          { label: "Selling rate", value: formatMoney(item.saleRate) },
          {
            label: "Buying rate",
            value: item.purchaseRate == null ? null : formatMoney(item.purchaseRate),
          },
          { label: item.kind === "service" ? "SAC" : "HSN", value: item.hsn },
          { label: "Barcode", value: item.barcode },
          {
            label: "Also comes in",
            value:
              item.packUnit &&
              `${item.packUnit} of ${formatQuantity(item.packSize ?? 0)} ${item.unit}`,
          },
          {
            label: "Order again at",
            value:
              item.reorderLevel > 0
                ? `${formatQuantity(item.reorderLevel)} ${item.unit}`
                : null,
          },
          ...item.gstRates.map((rate) => ({
            label: `GST from ${formatDate(rate.startsOn)}`,
            value: formatRate(rate.rate),
          })),
        ]}
      />
      {item.tracksStock && (
        <>
          <Branches item={item} />
          {item.tracksBatches && (
            <ItemBatches itemId={item.id} stock={stock} unit={item.unit} />
          )}
          <Movements item={item} />
        </>
      )}
      <RecordHistory entityType="item" entityId={item.id} />
    </div>
  )
}

function Actions({ item, hasStock }: { item: StockItem; hasStock: boolean }) {
  const { settings, can, basePath } = useWorkspace()
  const { at } = settings
  const [editing, setEditing] = useState(false)
  const setClosed = useChange(
    SetItemClosedDocument,
    item.closed ? "Back in use" : "Closed"
  )
  const mayClose = can("item.delete")
  return (
    <div className="flex flex-wrap gap-2">
      {can("item.edit") && <Button onClick={() => setEditing(true)}>Edit</Button>}
      {item.tracksStock && !item.closed && can("adjustment.add") && (
        <Button variant="outline" asChild>
          <Link href={`${basePath}/stock/adjustments/new`}>Correct stock</Link>
        </Button>
      )}
      {item.barcode && !item.closed && <LabelsDialog itemId={item.id} />}
      {mayClose && item.closed && (
        <Button
          variant="outline"
          onClick={() => setClosed.mutate({ at, id: item.id, closed: false })}
        >
          Use again
        </Button>
      )}
      {mayClose && !item.closed && !hasStock && (
        <ConfirmButton
          size="default"
          label="Close"
          title={`Close ${item.name}?`}
          description="New documents can no longer use it. Everything already written stays."
          confirmLabel="Close item"
          onConfirm={() => setClosed.mutate({ at, id: item.id, closed: true })}
        />
      )}
      {editing && <ItemSheet item={item} onClose={() => setEditing(false)} />}
    </div>
  )
}

function Branches({ item }: { item: StockItem }) {
  const rows = item.branches.filter((branch) => branch.quantity > 0)
  if (rows.length === 0) return null
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">Where it is</h2>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Branch</TableHead>
            <TableHead className="text-right">Stock</TableHead>
            {rows[0].value != null && (
              <>
                <TableHead className="text-right">Average cost</TableHead>
                <TableHead className="text-right">Value</TableHead>
              </>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.branchId} className="hover:bg-transparent">
              <TableCell>{row.branch}</TableCell>
              <TableCell className="text-right">
                {formatQuantity(row.quantity)} {item.unit}
              </TableCell>
              {row.value != null && (
                <>
                  <TableCell className="text-right">
                    {formatMoney(Math.round((row.value * 1000) / row.quantity))}
                  </TableCell>
                  <TableCell className="text-right">{formatMoney(row.value)}</TableCell>
                </>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  )
}

/** The page address behind a movement. */
function linkOf(row: { sourceType: string; sourceId: string }) {
  if (row.sourceType === "transfer") return `/stock/transfers/${row.sourceId}`
  if (row.sourceType === "adjustment") return `/stock/adjustments?open=${row.sourceId}`
  const kind = DOCUMENT_KINDS[row.sourceType as DocumentKind]
  return `${kind.path}/${row.sourceId}`
}

function Movements({ item }: { item: StockItem }) {
  const { at, basePath } = useWorkspace()
  const [starts, setStarts] = useState<(string | null)[]>([null])
  const query = useApi(
    StockMovementsDocument,
    { at, itemId: item.id, after: starts[starts.length - 1] },
    { keepPrevious: true }
  )
  if (query.isPending) return <Skeleton className="h-40" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const { rows, nextCursor } = query.data.stockMovements

  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">What came and went</h2>
      {rows.length === 0 ? (
        <ListEmpty
          title="Nothing has moved yet"
          hint="Enter a bill, or correct the stock with what is on the shelf today."
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Date</TableHead>
              <TableHead>For</TableHead>
              <TableHead className="hidden sm:table-cell">Branch</TableHead>
              <TableHead className="text-right">Change</TableHead>
              <TableHead className="text-right">Left there</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id} className="hover:bg-transparent">
                <TableCell>{formatDate(row.date)}</TableCell>
                <TableCell>
                  <Link
                    href={`${basePath}${linkOf(row)}`}
                    className="font-medium underline-offset-4 hover:underline"
                  >
                    {row.label}
                  </Link>
                  {row.batches && (
                    <span className="block text-xs whitespace-normal text-muted-foreground">
                      {row.batches}
                    </span>
                  )}
                </TableCell>
                <TableCell className="hidden sm:table-cell">{row.branch}</TableCell>
                <TableCell className="text-right">
                  {row.quantity === 0 ? (
                    <span className="text-muted-foreground">Cost only</span>
                  ) : (
                    `${row.quantity > 0 ? "+" : "−"}${formatQuantity(Math.abs(row.quantity))}`
                  )}
                </TableCell>
                <TableCell className="text-right">
                  {formatQuantity(row.quantityAfter)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {(starts.length > 1 || nextCursor) && (
        <div className="mt-3 flex justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={starts.length === 1}
            onClick={() => setStarts(starts.slice(0, -1))}
          >
            Newer
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!nextCursor}
            onClick={() => nextCursor && setStarts([...starts, nextCursor])}
          >
            Older
          </Button>
        </div>
      )}
    </section>
  )
}
