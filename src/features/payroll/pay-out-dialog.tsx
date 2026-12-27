"use client"

import { useState } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { toast } from "sonner"
import { LoadError } from "@/components/common/load-error"
import { SubmitButton } from "@/components/common/submit-button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  PayslipsDocument,
  RecordSalaryPaymentDocument,
  type PayslipsQuery,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useRefresh } from "@/lib/use-change"
import { todayInIndia } from "@/shared/dates"
import { formatMoney, sum } from "@/shared/money"
import { MoneyAccountField } from "./money-account-field"
import type { PayRun } from "./run-screen"

type Row = PayslipsQuery["payslips"]["rows"][number]

/** Everyone who was not paid yet, however many pages that is. */
async function loadUnpaid(at: { organisation: string }, runId: string): Promise<Row[]> {
  const rows: Row[] = []
  let after: string | null = null
  do {
    const { payslips }: PayslipsQuery = await callApi(PayslipsDocument, {
      at,
      runId,
      view: "unpaid",
      first: 100,
      after,
    })
    rows.push(...payslips.rows)
    after = payslips.nextCursor ?? null
  } while (after)
  return rows
}

export function PayOutDialog({ run, onClose }: { run: PayRun; onClose: () => void }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const unpaid = useQuery({
    queryKey: ["unpaid salaries", at, run.id],
    queryFn: () => loadUnpaid(at, run.id),
  })
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
  const [date, setDate] = useState(todayInIndia())
  const [accountId, setAccountId] = useState("")
  const chosen = (unpaid.data ?? []).filter((row) => !skipped.has(row.id))
  const save = useMutation({
    mutationFn: () =>
      callApi(RecordSalaryPaymentDocument, {
        at,
        runId: run.id,
        values: { payslipIds: chosen.map((row) => row.id), date, accountId },
      }),
    onSuccess: async () => {
      toast.success("Payment recorded")
      onClose()
      await refresh()
    },
  })
  const toggle = (id: string) => {
    const next = new Set(skipped)
    if (!next.delete(id)) next.add(id)
    setSkipped(next)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Record payment</DialogTitle>
          <DialogDescription>
            After the bank has paid the salaries. The app itself never moves money.
          </DialogDescription>
        </DialogHeader>
        {unpaid.isPending && <Skeleton className="h-40" />}
        {unpaid.isError && (
          <LoadError error={unpaid.error} onRetry={() => unpaid.refetch()} />
        )}
        {unpaid.data && (
          <form
            className="flex flex-col gap-5"
            onSubmit={(event) => {
              event.preventDefault()
              save.mutate()
            }}
          >
            <div className="flex max-h-60 flex-col gap-3 overflow-y-auto py-1">
              {unpaid.data.map((row) => (
                <Field key={row.id} orientation="horizontal">
                  <Checkbox
                    id={row.id}
                    checked={!skipped.has(row.id)}
                    onCheckedChange={() => toggle(row.id)}
                  />
                  <FieldLabel
                    htmlFor={row.id}
                    className="w-full justify-between font-normal"
                  >
                    <span>{row.name}</span>
                    <span className="tabular-nums">{formatMoney(row.net)}</span>
                  </FieldLabel>
                </Field>
              ))}
            </div>
            <div className="grid grid-cols-2 items-start gap-4">
              <Field>
                <FieldLabel htmlFor="paid-on">Paid on</FieldLabel>
                <Input
                  id="paid-on"
                  type="date"
                  max={todayInIndia()}
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                />
              </Field>
              <MoneyAccountField
                label="Paid from"
                value={accountId}
                onChange={setAccountId}
              />
            </div>
            {save.isError && <FieldError>{messageOf(save.error)}</FieldError>}
            <DialogFooter>
              <SubmitButton
                size="default"
                pending={save.isPending}
                disabled={chosen.length === 0 || !accountId || !date || save.isPending}
              >
                Record {formatMoney(sum(chosen.map((row) => row.net)))}
              </SubmitButton>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
