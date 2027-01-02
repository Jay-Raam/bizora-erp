"use client"

import { ReceiptTextIcon } from "lucide-react"
import { useState } from "react"
import { ConfirmButton } from "@/components/common/confirm-button"
import { Facts } from "@/components/common/facts"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  CancelCounterSaleDocument,
  CounterDayDocument,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { todayInIndia } from "@/shared/dates"
import { formatMoney, sum } from "@/shared/money"
import { PAY_MODE_LABELS, PAY_MODES } from "@/shared/trade/counter"
import { ReceiptDialog, type ReceiptFacts } from "./receipt"

const timeOf = (moment: string) =>
  new Date(moment).toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  })

/** What came in on one day, to count the drawer in the evening. */
export function CounterDay() {
  const { at, can } = useWorkspace()
  const [date, setDate] = useState(todayInIndia)
  const [receipt, setReceipt] = useState<ReceiptFacts | null>(null)
  const query = useApi(CounterDayDocument, { at, date }, { enabled: date !== "" })
  const cancel = useChange(CancelCounterSaleDocument, "Sale taken back")
  const mayCancel = can("receipt.delete") && can("invoice.delete")
  const sales = query.data?.counterDay ?? []
  const valid = sales.filter((sale) => !sale.cancelled)

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Field className="max-w-48">
        <FieldLabel htmlFor="counter-day">Day</FieldLabel>
        <Input
          id="counter-day"
          type="date"
          max={todayInIndia()}
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
      </Field>
      {query.isPending && <Skeleton className="h-40" />}
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      {query.data && sales.length === 0 && (
        <ListEmpty
          title="Nothing was sold at the counter"
          hint="Sales that you finish there show up here."
        />
      )}
      {sales.length > 0 && (
        <>
          <Facts
            className="sm:grid-cols-4"
            facts={[
              ...PAY_MODES.map((mode) => ({
                label: PAY_MODE_LABELS[mode],
                value: formatMoney(
                  sum(
                    valid.filter((sale) => sale.mode === mode).map((one) => one.payable)
                  )
                ),
              })),
              { label: "Sales", value: valid.length },
            ]}
          />
          <p className="text-sm text-muted-foreground">
            The cash here, and what was in the drawer in the morning, should be in the
            drawer now.
          </p>
          <ul className="divide-y border-y">
            {sales.map((sale) => (
              <li
                key={sale.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3"
              >
                <div className="min-w-0 flex-1 basis-44">
                  <p className="text-sm font-medium">
                    {sale.number}
                    {!sale.isWalkIn && `, ${sale.customer}`}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {timeOf(sale.at)}, {PAY_MODE_LABELS[sale.mode]}, by {sale.soldBy}
                  </p>
                </div>
                {sale.cancelled && <Badge variant="secondary">Cancelled</Badge>}
                <p
                  className={`text-sm font-semibold ${sale.cancelled ? "text-muted-foreground line-through" : ""}`}
                >
                  {formatMoney(sale.payable)}
                </p>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Receipt of ${sale.number}`}
                  onClick={() => setReceipt({ ...sale, given: sale.given ?? null })}
                >
                  <ReceiptTextIcon />
                </Button>
                {mayCancel && !sale.cancelled && (
                  <ConfirmButton
                    label="Cancel"
                    title={`Take back ${sale.number}?`}
                    description={`The goods go back into stock, and ${formatMoney(sale.payable)} goes back to the customer. This cannot be undone.`}
                    confirmLabel="Take it back"
                    disabled={cancel.isPending}
                    onConfirm={() => cancel.mutate({ at, id: sale.id })}
                  />
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {receipt && <ReceiptDialog facts={receipt} onClose={() => setReceipt(null)} />}
    </div>
  )
}
