"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AddStatutoryBonusDocument,
  StatutoryBonusDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { startOfFinancialYear, todayInIndia } from "@/shared/dates"
import { formatMoney, parseRupees, sum } from "@/shared/money"
import { parsePercent } from "@/shared/typed-numbers"

/** The yearly bonus the law asks for, for everyone who is owed it. */
export function BonusDialog() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline">Statutory bonus</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Statutory bonus</DialogTitle>
          <DialogDescription>
            For those with wages up to ₹21,000 a month who worked 30 days or more.
            Absences are not taken off.
          </DialogDescription>
        </DialogHeader>
        <Bonus />
      </DialogContent>
    </Dialog>
  )
}

function Bonus() {
  const { at } = useWorkspace().settings
  const thisYear = Number(startOfFinancialYear(todayInIndia()).slice(0, 4))
  const [year, setYear] = useState(thisYear - 1)
  const [rateText, setRate] = useState("8.33")
  const [limitText, setLimit] = useState("7000")
  const [month, setMonth] = useState(() => todayInIndia().slice(0, 7))
  const rate = parsePercent(rateText) ?? 0
  const limit = parseRupees(limitText) ?? 0
  const fits = rate >= 833 && rate <= 2000 && limit >= 700_000 && limit <= 2_100_000
  const query = useApi(
    StatutoryBonusDocument,
    { at, year, rate, limit },
    { enabled: fits }
  )
  const refresh = useRefresh()
  const add = useMutation({
    mutationFn: () =>
      callApi(AddStatutoryBonusDocument, { at, year, rate, limit, month }),
    onSuccess: async ({ addStatutoryBonus }) => {
      toast.success(`Added for ${addStatutoryBonus}`)
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  const rows = query.data?.statutoryBonus ?? []
  const waiting = rows.filter((row) => !row.added)

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3">
        <Field>
          <FieldLabel htmlFor="bonus-year">Year starting April</FieldLabel>
          <Input
            id="bonus-year"
            type="number"
            min={2015}
            max={thisYear}
            value={year}
            onChange={(event) => setYear(Number(event.target.value) || thisYear)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="bonus-rate">Rate %</FieldLabel>
          <Input
            id="bonus-rate"
            inputMode="decimal"
            value={rateText}
            onChange={(event) => setRate(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="bonus-limit">Wages counted up to (₹)</FieldLabel>
          <Input
            id="bonus-limit"
            inputMode="decimal"
            value={limitText}
            onChange={(event) => setLimit(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="bonus-month">Pay with payroll of</FieldLabel>
          <Input
            id="bonus-month"
            type="month"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
          />
        </Field>
      </div>
      {!fits && (
        <p className="text-sm text-destructive">
          The rate is 8.33 to 20, and the wages counted ₹7,000 to ₹21,000.
        </p>
      )}
      {fits && query.isPending && <Skeleton className="h-32" />}
      {query.data && rows.length === 0 && (
        <p className="text-sm text-muted-foreground">Nobody is owed a bonus for it.</p>
      )}
      <ul className="flex flex-col divide-y text-sm">
        {rows.map((row) => (
          <li key={row.employeeId} className="flex justify-between gap-3 py-2">
            <span>
              {row.name}, {row.months} months{row.added && " (added)"}
            </span>
            <span className="font-medium">{formatMoney(row.amount)}</span>
          </li>
        ))}
      </ul>
      {waiting.length > 0 && (
        <SubmitButton
          type="button"
          size="default"
          pending={add.isPending}
          disabled={add.isPending || month === ""}
          onClick={() => add.mutate()}
        >
          Add {formatMoney(sum(waiting.map((row) => row.amount)))} to the payroll
        </SubmitButton>
      )}
    </div>
  )
}
