"use client"

import { useState } from "react"
import { LoadError } from "@/components/common/load-error"
import { SubmitButton } from "@/components/common/submit-button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Choice } from "@/features/settings/choice"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  BookDepreciationDocument,
  DepreciationPreviewDocument,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { addMonths, formatDate, startOfMonth, todayInIndia } from "@/shared/dates"
import { formatMoney } from "@/shared/money"

/** Shows each amount first, so that nobody books something they have not seen. */
export function DepreciationDialog({ onClose }: { onClose: () => void }) {
  const { settings, branch, openBranches } = useWorkspace()
  const branches = openBranches.filter((entry) => settings.can("asset.edit", entry.slug))
  const lastMonth = addMonths(startOfMonth(todayInIndia()), -1).slice(0, 7)
  const [branchId, setBranchId] = useState(branch?.id ?? branches[0]?.id ?? "")
  const [month, setMonth] = useState(lastMonth)
  const ready = branchId !== "" && /^20\d\d-\d\d$/.test(month) && month <= lastMonth
  const preview = useApi(
    DepreciationPreviewDocument,
    { at: settings.at, branchId, month },
    { enabled: ready }
  )
  const book = useChange(BookDepreciationDocument, "Depreciation booked")
  const found = ready ? preview.data?.depreciationPreview : undefined

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Book depreciation</DialogTitle>
          <DialogDescription>
            Everything up to the end of this month that is not in the books yet.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          {!branch && (
            <Field>
              <FieldLabel>Branch</FieldLabel>
              <Choice
                label="Branch"
                value={branchId}
                onChange={setBranchId}
                options={branches.map((entry) => ({
                  value: entry.id,
                  label: entry.name,
                }))}
              />
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="depreciation-month">Until the end of</FieldLabel>
            <Input
              id="depreciation-month"
              type="month"
              max={lastMonth}
              value={month}
              onChange={(event) => setMonth(event.target.value)}
            />
          </Field>
        </div>
        {!ready && (
          <p className="text-sm text-muted-foreground">Choose a month that is over.</p>
        )}
        {ready && preview.isPending && <Skeleton className="h-24" />}
        {ready && preview.isError && (
          <LoadError error={preview.error} onRetry={() => preview.refetch()} />
        )}
        {found && found.lines.length === 0 && (
          <p className="text-sm text-muted-foreground">
            There is nothing to book until {formatDate(found.through)}.
          </p>
        )}
        {found && found.lines.length > 0 && (
          <div className="max-h-64 overflow-y-auto">
            <ul className="divide-y border-y text-sm">
              {found.lines.map((line) => (
                <li key={line.assetId} className="flex justify-between gap-3 py-2">
                  <span className="min-w-0 truncate">{line.name}</span>
                  <span>{formatMoney(line.amount)}</span>
                </li>
              ))}
              <li className="flex justify-between gap-3 py-2 font-semibold">
                <span>Total</span>
                <span>{formatMoney(found.total)}</span>
              </li>
            </ul>
          </div>
        )}
        <DialogFooter>
          <SubmitButton
            type="button"
            size="default"
            pending={book.isPending}
            disabled={book.isPending || !found || found.total === 0}
            onClick={() =>
              book.mutate({ at: settings.at, branchId, month }, { onSuccess: onClose })
            }
          >
            Book it
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
