"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { DownloadIcon } from "lucide-react"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DividedList } from "@/components/common/divided-list"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  CancelTdsPaymentDocument,
  TdsBillsFileDocument,
  TdsYearDocument,
  type TdsYearQuery,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { download, fileName } from "@/lib/download"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import {
  formatDate,
  formatMonth,
  startOfFinancialYear,
  todayInIndia,
} from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { TDS_KINDS, tdsReturnDueOn } from "@/shared/tds"
import { PayTdsDialog } from "./pay-tds-dialog"

type Month = TdsYearQuery["tdsYear"]["months"][number]
type Payment = TdsYearQuery["tdsYear"]["payments"][number]

/** The new Income-tax Act begins with this one. */
const FIRST_YEAR = 2026
const QUARTERS = [
  "April to June",
  "July to September",
  "October to December",
  "January to March",
]

/** Tax held back from vendors, and its way to the government. */
export function TdsScreen() {
  const { settings, canEverywhere } = useWorkspace()
  const { at } = settings
  const allowed = canEverywhere("tds.view")
  const thisYear = Number(startOfFinancialYear(todayInIndia()).slice(0, 4))
  const [year, setYear] = useState(thisYear)
  const [paying, setPaying] = useState<Month | null>(null)
  const query = useApi(TdsYearDocument, { at, year }, { enabled: allowed })
  if (!allowed) return <NoAccess what="TDS" />
  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <PageHeader
        title="TDS on bills"
        description="Tax you hold back from vendors. You pay it on the income tax portal and note it here."
      >
        <NativeSelect
          aria-label="Financial year"
          value={year}
          onChange={(event) => setYear(Number(event.target.value))}
        >
          {Array.from({ length: thisYear - FIRST_YEAR + 1 }, (_, index) => (
            <NativeSelectOption key={index} value={FIRST_YEAR + index}>
              {FIRST_YEAR + index}-{String(FIRST_YEAR + index + 1).slice(2)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </PageHeader>
      {query.isPending && <Skeleton className="h-72" />}
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      {query.data &&
        (query.data.tdsYear.months.length === 0 ? (
          <ListEmpty
            title="No tax was held back in this year"
            hint="Open a vendor, press Edit and choose what to hold back. Their next bills then work it out."
          />
        ) : (
          <>
            <Months months={query.data.tdsYear.months} onPay={setPaying} />
            <Payments payments={query.data.tdsYear.payments} />
          </>
        ))}
      <Statement year={year} />
      <p className="text-sm text-muted-foreground">
        Rates and limits are those of January 2027. Ask your accountant before you rely on
        them, also for advances, payments abroad and certificates for a lower rate. The
        list on the portal decides about the payment code.
      </p>
      {paying && <PayTdsDialog month={paying} onClose={() => setPaying(null)} />}
    </div>
  )
}

function Months({ months, onPay }: { months: Month[]; onPay: (month: Month) => void }) {
  const mayPay = useWorkspace().canEverywhere("tds.add")
  const today = todayInIndia()
  return (
    <DividedList>
      {months.toReversed().map((entry) => {
        const isLate = entry.left > 0 && entry.dueOn < today
        return (
          <Item key={entry.month} className="px-1 py-4">
            <ItemContent className="min-w-0">
              <ItemTitle>
                {formatMonth(entry.month)}
                {entry.left <= 0 ? (
                  <Badge variant="secondary" className="bg-primary/10 text-primary">
                    Paid
                  </Badge>
                ) : (
                  <Badge
                    variant="secondary"
                    className={isLate ? "bg-due/12 text-due" : undefined}
                  >
                    {isLate ? "Was due" : "Due"} {formatDate(entry.dueOn)}
                  </Badge>
                )}
              </ItemTitle>
              <ItemDescription className="line-clamp-none">
                {entry.kinds.map(({ code, kind, tax, bills }) => (
                  <span key={code} className="block">
                    {TDS_KINDS[kind].label}, code {code}: {formatMoney(tax)} from {bills}{" "}
                    {bills === 1 ? "bill" : "bills"}
                  </span>
                ))}
                {entry.left < 0 && (
                  <span className="block">
                    {formatMoney(-entry.left)} more was paid than held back, because a
                    bill changed afterwards.
                  </span>
                )}
              </ItemDescription>
            </ItemContent>
            <ItemActions className="flex-col items-end gap-2">
              <span className="font-medium">{formatMoney(Math.max(entry.left, 0))}</span>
              {entry.paid > 0 && entry.left > 0 && (
                <span className="text-xs text-muted-foreground">
                  of {formatMoney(entry.deducted)}
                </span>
              )}
              {mayPay && entry.left > 0 && (
                <Button
                  size="sm"
                  aria-label={`Note the payment of ${formatMonth(entry.month)}`}
                  onClick={() => onPay(entry)}
                >
                  I paid it
                </Button>
              )}
            </ItemActions>
          </Item>
        )
      })}
    </DividedList>
  )
}

function Payments({ payments }: { payments: Payment[] }) {
  const { settings, canEverywhere } = useWorkspace()
  const cancel = useChange(CancelTdsPaymentDocument, "Payment cancelled")
  if (payments.length === 0) return null
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">
        Paid to the government
      </h2>
      <DividedList>
        {payments.toReversed().map((payment) => (
          <Item key={payment.id} className="px-1 py-3">
            <ItemContent className="min-w-0">
              <ItemTitle className={payment.cancelled ? "line-through" : undefined}>
                {formatMoney(payment.amount)} for {formatMonth(payment.month)}
              </ItemTitle>
              <ItemDescription>
                {formatDate(payment.date)}, {payment.account}. BSR {payment.bsrCode},
                challan {payment.challan}
                {payment.cancelled && ". Cancelled"}
              </ItemDescription>
            </ItemContent>
            {!payment.cancelled && canEverywhere("tds.delete") && (
              <ItemActions>
                <ConfirmButton
                  label="Cancel"
                  title="Cancel this payment?"
                  description="For one that was entered by mistake. The tax is open again, and the books are put right."
                  confirmLabel="Cancel payment"
                  disabled={cancel.isPending}
                  onConfirm={() => cancel.mutate({ at: settings.at, id: payment.id })}
                />
              </ItemActions>
            )}
          </Item>
        ))}
      </DividedList>
    </section>
  )
}

/** The figures of a quarter, to prepare Form 140. */
function Statement({ year }: { year: number }) {
  const { at } = useWorkspace().settings
  const [quarter, setQuarter] = useState(() => {
    const month = Number(todayInIndia().slice(5, 7))
    return Math.floor(((month + 8) % 12) / 3) + 1
  })
  const make = useMutation({
    mutationFn: () => callApi(TdsBillsFileDocument, { at, year, quarter }),
    onSuccess: ({ tdsBillsFile }) =>
      download(
        `${fileName("tds-bills", String(year), `q${quarter}`)}.csv`,
        tdsBillsFile,
        "text/csv"
      ),
    onError: (error) => toast.error(messageOf(error)),
  })
  return (
    <section>
      <h2 className="text-lg font-semibold tracking-tight">Quarterly statement</h2>
      <p className="mb-3 text-sm text-muted-foreground">
        Every bill with its PAN, tax and challan, to prepare Form 140 (once 26Q). This
        quarter is due on {formatDate(tdsReturnDueOn(year, quarter))}. Keep the file safe.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Field className="w-56">
          <FieldLabel htmlFor="tds-quarter">Quarter</FieldLabel>
          <NativeSelect
            id="tds-quarter"
            className="w-full"
            value={quarter}
            onChange={(event) => setQuarter(Number(event.target.value))}
          >
            {QUARTERS.map((label, index) => (
              <NativeSelectOption key={label} value={index + 1}>
                {label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Button variant="outline" disabled={make.isPending} onClick={() => make.mutate()}>
          <DownloadIcon /> Download
        </Button>
      </div>
    </section>
  )
}
