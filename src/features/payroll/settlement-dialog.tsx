"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AddPayExtraDocument,
  SettlementEstimateDocument,
  type ExtraKind,
  type SettlementEstimateQuery,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { todayInIndia } from "@/shared/dates"
import { formatMoney, parseRupees, toRupeesText } from "@/shared/money"
import { leavePayOf } from "@/shared/payroll/settlement"

type Employee = { id: string; name: string }

/** Gratuity and pay for unused leave, worked out for HR to check and add. */
export function SettlementDialog({
  employee,
  onClose,
}: {
  employee: Employee
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const [lastDay, setLastDay] = useState(todayInIndia)
  const [needsYears, setNeedsYears] = useState(5)
  const query = useApi(
    SettlementEstimateDocument,
    { at, employeeId: employee.id, lastDay, needsYears },
    { enabled: lastDay !== "" }
  )

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Gratuity and leave pay</DialogTitle>
          <DialogDescription>
            For {employee.name}. These are estimates. Check them before adding.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="settle-last">Last working day</FieldLabel>
            <Input
              id="settle-last"
              type="date"
              value={lastDay}
              onChange={(event) => setLastDay(event.target.value)}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="settle-terms">Gratuity is owed after</FieldLabel>
            <NativeSelect
              id="settle-terms"
              className="w-full"
              value={needsYears}
              onChange={(event) => setNeedsYears(Number(event.target.value))}
            >
              <NativeSelectOption value={5}>5 years (permanent)</NativeSelectOption>
              <NativeSelectOption value={1}>1 year (fixed term)</NativeSelectOption>
              <NativeSelectOption value={0}>Death or disablement</NativeSelectOption>
            </NativeSelect>
          </Field>
        </FieldGroup>
        {query.isPending && <Skeleton className="h-40" />}
        {query.isError && (
          <p className="text-sm text-destructive">{messageOf(query.error)}</p>
        )}
        {query.data && (
          <Amounts
            key={`${lastDay}-${needsYears}`}
            employee={employee}
            month={lastDay.slice(0, 7)}
            estimate={query.data.settlement}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function Amounts({
  employee,
  month,
  estimate,
}: {
  employee: Employee
  month: string
  estimate: SettlementEstimateQuery["settlement"]
}) {
  const [days, setDays] = useState(String(estimate.leaveDays))
  const [gratuity, setGratuity] = useState(toRupeesText(estimate.gratuity))
  const [leave, setLeave] = useState(toRupeesText(estimate.leavePay))

  if (estimate.wages === 0)
    return (
      <p className="text-sm text-muted-foreground">
        There is no approved salary on that day, so nothing can be worked out.
      </p>
    )
  return (
    <FieldGroup className="border-t pt-4">
      <p className="text-sm text-muted-foreground">
        Service: {estimate.years} years and {estimate.months} months. Wages counted:{" "}
        {formatMoney(estimate.wages)} a month (never less than half of the whole pay).
      </p>
      <Amount
        id="settle-gratuity"
        label="Gratuity"
        hint={
          estimate.eligible
            ? "Wages × 15 ÷ 26 for each year, ₹20 lakh at most."
            : "Not owed yet with this length of service."
        }
        value={gratuity}
        onChange={setGratuity}
        kind="gratuity"
        employee={employee}
        month={month}
      />
      <Field>
        <FieldLabel htmlFor="settle-days">Days of leave to pay</FieldLabel>
        <Input
          id="settle-days"
          inputMode="decimal"
          value={days}
          onChange={(event) => {
            setDays(event.target.value)
            const number = Number(event.target.value)
            if (number >= 0) setLeave(toRupeesText(leavePayOf(estimate.wages, number)))
          }}
        />
      </Field>
      <Amount
        id="settle-leave"
        label="Pay for unused leave"
        hint="One day is a 26th of the monthly wages."
        value={leave}
        onChange={setLeave}
        kind="encashment"
        employee={employee}
        month={month}
      />
    </FieldGroup>
  )
}

function Amount({
  id,
  label,
  hint,
  value,
  onChange,
  kind,
  employee,
  month,
}: {
  id: string
  label: string
  hint: string
  value: string
  onChange: (value: string) => void
  kind: Extract<ExtraKind, "gratuity" | "encashment">
  employee: Employee
  month: string
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const amount = parseRupees(value)
  const add = useMutation({
    mutationFn: () =>
      callApi(AddPayExtraDocument, {
        at,
        values: { employeeId: employee.id, month, kind, label, amount: amount! },
      }),
    onSuccess: async () => {
      toast.success(`${label} added to the payroll of that month`)
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label} (₹)</FieldLabel>
      <div className="flex gap-2">
        <Input
          id={id}
          inputMode="decimal"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          disabled={!amount || add.isPending || add.isSuccess}
          onClick={() => add.mutate()}
        >
          {add.isSuccess ? "Added" : "Add to payroll"}
        </Button>
      </div>
      <FieldDescription>{hint}</FieldDescription>
    </Field>
  )
}
