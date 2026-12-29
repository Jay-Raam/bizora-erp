"use client"

import { useState } from "react"
import { ConfirmButton } from "@/components/common/confirm-button"
import { Facts } from "@/components/common/facts"
import { LoadError } from "@/components/common/load-error"
import { SubmitButton } from "@/components/common/submit-button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { RecordHistory } from "@/features/history/record-history"
import { RecordApproval } from "@/features/approvals/record-approval"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AccountChoicesDocument,
  CancelExpenseDocument,
  ExpensesDocument,
  PayExpenseDocument,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate, todayInIndia } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { AddBill, BillPreview } from "./bill"
import { ExpenseStatusBadge } from "./expense-status"

/** One expense, with what can be done with it now. */
export function ExpenseSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { settings } = useWorkspace()
  const query = useApi(ExpensesDocument, { at: settings.at, id })
  const expense = query.data?.expenses.rows[0]
  const cancel = useChange(CancelExpenseDocument, "Expense cancelled")
  const open = expense && !["cancelled", "stopped"].includes(expense.status)

  return (
    <Sheet open onOpenChange={(next) => !next && onClose()}>
      <SheetContent className="w-full sm:max-w-xl">
        <SheetHeader>
          <SheetTitle className="text-lg">{expense?.description ?? "Expense"}</SheetTitle>
          <SheetDescription>
            {expense
              ? `${expense.isClaim ? "Claimed by" : "Paid to"} ${expense.payee || "nobody named"}`
              : "Loading"}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-4">
          {query.isPending && <Skeleton className="h-48" />}
          {query.isError && (
            <LoadError error={query.error} onRetry={() => query.refetch()} />
          )}
          {expense && (
            <>
              <div className="flex items-center justify-between gap-3">
                <p className="text-3xl font-semibold tracking-tight">
                  {formatMoney(expense.amount)}
                </p>
                <ExpenseStatusBadge status={expense.status} />
              </div>
              <Facts
                className="sm:grid-cols-2"
                facts={[
                  { label: "Date", value: formatDate(expense.date) },
                  { label: "For", value: expense.category },
                  { label: "Branch", value: expense.branch },
                  {
                    label: "Paid",
                    value: expense.paidOn
                      ? `${formatDate(expense.paidOn)}, from ${expense.paidFrom}`
                      : "Not yet",
                  },
                ]}
              />
              {expense.status === "approved" && settings.can("expense.edit") && (
                <Pay id={expense.id} />
              )}
              <section className="flex flex-col gap-2">
                <h2 className="text-lg font-semibold tracking-tight">Bill</h2>
                {expense.hasBill ? (
                  <BillPreview expenseId={expense.id} />
                ) : open &&
                  (settings.can("expense.add") || settings.can("expense.edit")) ? (
                  <div>
                    <AddBill expenseId={expense.id} />
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">None attached.</p>
                )}
              </section>
              <RecordApproval kind="expense" id={id} />
              <RecordHistory entityType="expense" entityId={id} />
            </>
          )}
        </div>
        {open && settings.can("expense.delete") && (
          <SheetFooter>
            <ConfirmButton
              variant="outline"
              size="default"
              label="Cancel expense"
              title="Cancel this expense?"
              description="Money already recorded as paid is put back in the books."
              confirmLabel="Cancel expense"
              disabled={cancel.isPending}
              onConfirm={() => cancel.mutate({ at: settings.at, id })}
            />
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  )
}

function Pay({ id }: { id: string }) {
  const { settings } = useWorkspace()
  const money = useApi(AccountChoicesDocument, { at: settings.at, purpose: "money" })
  const [date, setDate] = useState(todayInIndia)
  const [paidFromId, setPaidFromId] = useState("")
  const pay = useChange(PayExpenseDocument, "Claim paid")
  return (
    <div className="flex flex-wrap items-end gap-3 rounded-lg border p-4">
      <Field className="min-w-40 flex-1">
        <FieldLabel htmlFor="pay-from">Pay from</FieldLabel>
        <NativeSelect
          id="pay-from"
          className="w-full"
          value={paidFromId}
          onChange={(event) => setPaidFromId(event.target.value)}
        >
          <NativeSelectOption value="">Choose</NativeSelectOption>
          {(money.data?.accountChoices ?? []).map((account) => (
            <NativeSelectOption key={account.id} value={account.id}>
              {account.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      <Field className="w-40">
        <FieldLabel htmlFor="pay-on">On</FieldLabel>
        <Input
          id="pay-on"
          type="date"
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
      </Field>
      <SubmitButton
        type="button"
        size="default"
        pending={pay.isPending}
        disabled={pay.isPending || !paidFromId || !date}
        onClick={() => pay.mutate({ at: settings.at, id, date, paidFromId })}
      >
        Pay the claim
      </SubmitButton>
    </div>
  )
}
