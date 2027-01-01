"use client"

import { BackLink } from "@/components/common/back-link"
import { ConfirmButton } from "@/components/common/confirm-button"
import { Facts } from "@/components/common/facts"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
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
  CancelTransferDocument,
  ReceiveTransferDocument,
  TransferDocument,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate, todayInIndia } from "@/shared/dates"
import { formatRate } from "@/shared/gst"
import { formatMoney, formatQuantity } from "@/shared/money"
import { TransferStatusBadge } from "./transfer-list"

export function TransferPage({ id }: { id: string }) {
  const { settings, basePath } = useWorkspace()
  const { at } = settings
  const allowed = settings.can("transfer.view")
  const query = useApi(TransferDocument, { at, id }, { enabled: allowed })
  const receive = useChange(ReceiveTransferDocument, "Goods received")
  const cancel = useChange(CancelTransferDocument, "Transfer cancelled")
  if (!allowed) return <NoAccess what="stock" />
  if (query.isPending) return <Skeleton className="h-96 max-w-4xl" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const { transfer } = query.data
  const date = todayInIndia()

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <div>
        <BackLink href={`${basePath}/stock/transfers`}>Transfers</BackLink>
        <PageHeader
          title={`${transfer.from} to ${transfer.to}`}
          description={`${transfer.isTaxInvoice ? "Tax invoice" : "Delivery challan"} ${transfer.number}`}
        >
          <TransferStatusBadge status={transfer.status} />
        </PageHeader>
      </div>
      {(transfer.canReceive || transfer.canCancel) && (
        <div className="flex flex-wrap gap-2">
          {transfer.canReceive && (
            <ConfirmButton
              size="default"
              variant="default"
              label="The goods have arrived"
              title={`Receive ${transfer.number}?`}
              description={`Everything on it goes into the stock of ${transfer.to}. If something is missing, correct the stock afterwards.`}
              confirmLabel="Receive goods"
              onConfirm={() => receive.mutate({ at, id, date })}
            />
          )}
          {transfer.canCancel && (
            <ConfirmButton
              size="default"
              variant="outline"
              label="Cancel transfer"
              title={`Cancel ${transfer.number}?`}
              description={`The goods go back into the stock of ${transfer.from}.`}
              confirmLabel="Cancel transfer"
              onConfirm={() => cancel.mutate({ at, id, date })}
            />
          )}
        </div>
      )}
      <Facts
        facts={[
          { label: "Sent", value: formatDate(transfer.date) },
          {
            label: "Arrived",
            value: transfer.receivedOn ? formatDate(transfer.receivedOn) : null,
          },
          { label: "Value at cost", value: formatMoney(transfer.value) },
          { label: "GST", value: transfer.tax > 0 ? formatMoney(transfer.tax) : null },
          { label: "Sent by", value: transfer.createdBy },
          { label: "Note", value: transfer.notes },
        ]}
      />
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Item</TableHead>
            <TableHead className="text-right">Quantity</TableHead>
            <TableHead className="text-right">Value</TableHead>
            {transfer.isTaxInvoice && <TableHead className="text-right">GST</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {transfer.lines.map((line, index) => (
            <TableRow key={index} className="hover:bg-transparent">
              <TableCell className="whitespace-normal">
                {line.item}
                <span className="block text-xs text-muted-foreground">
                  HSN {line.hsn}
                  {line.batches && `, batch ${line.batches}`}
                </span>
              </TableCell>
              <TableCell className="text-right">
                {formatQuantity(line.quantity)} {line.unit}
              </TableCell>
              <TableCell className="text-right">{formatMoney(line.value)}</TableCell>
              {transfer.isTaxInvoice && (
                <TableCell className="text-right">
                  {formatMoney(line.tax)} ({formatRate(line.gstRate)})
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <RecordHistory entityType="transfer" entityId={transfer.id} />
    </div>
  )
}
