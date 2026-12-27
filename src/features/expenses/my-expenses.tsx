"use client"

import { useState } from "react"
import { ConfirmButton } from "@/components/common/confirm-button"
import { LoadError } from "@/components/common/load-error"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { CancelExpenseDocument, MyExpensesDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { AddBill, SeeBill } from "./bill"
import { ClaimExpenseDialog } from "./expense-form"
import { ExpenseStatusBadge } from "./expense-status"

/** On "My work": what one has claimed, and where each claim stands. */
export function MyExpenses() {
  const { at } = useWorkspace().settings
  const [claiming, setClaiming] = useState(false)
  const query = useApi(MyExpensesDocument, { at })
  const cancel = useChange(CancelExpenseDocument, "Claim taken back")

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-tight">Expense claims</h2>
        <Button variant="outline" onClick={() => setClaiming(true)}>
          Claim an expense
        </Button>
      </div>
      {query.isPending && <Skeleton className="h-24" />}
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      {query.data?.myExpenses.rows.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nothing claimed yet. Money you spend for work is asked back here.
        </p>
      )}
      <ul className="flex flex-col divide-y">
        {query.data?.myExpenses.rows.map((claim) => (
          <li key={claim.id} className="flex items-start justify-between gap-3 py-3">
            <div className="min-w-0 text-sm">
              <p className="font-medium">{claim.description}</p>
              <p className="text-muted-foreground">
                {formatDate(claim.date)}, {formatMoney(claim.amount)}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <ExpenseStatusBadge status={claim.status} />
              {claim.hasBill ? (
                <SeeBill expenseId={claim.id} title={claim.description} />
              ) : (
                !["stopped", "cancelled"].includes(claim.status) && (
                  <AddBill expenseId={claim.id} />
                )
              )}
              {claim.status === "approval" && (
                <ConfirmButton
                  label="Take back"
                  title="Take back this claim?"
                  description="Nobody will be asked to approve it."
                  confirmLabel="Take back"
                  disabled={cancel.isPending}
                  onConfirm={() => cancel.mutate({ at, id: claim.id })}
                />
              )}
            </div>
          </li>
        ))}
      </ul>
      {claiming && <ClaimExpenseDialog onClose={() => setClaiming(false)} />}
    </section>
  )
}
