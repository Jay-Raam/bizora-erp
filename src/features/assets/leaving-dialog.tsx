"use client"

import { useState } from "react"
import { SubmitButton } from "@/components/common/submit-button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { MoneyAccountField } from "@/features/payroll/money-account-field"
import { Choice } from "@/features/settings/choice"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { TakeOutAssetDocument, type AssetQuery } from "@/graphql/generated/graphql"
import { useChange } from "@/lib/use-change"
import { leavingSchema, type LEAVING } from "@/shared/accounting/asset.schema"
import { todayInIndia } from "@/shared/dates"
import { parseRupees } from "@/shared/money"

export const LEAVING_LABELS: Record<(typeof LEAVING)[number], string> = {
  invoiced: "Sold, with an invoice",
  money: "Sold, without an invoice",
  scrapped: "Thrown away or lost",
}

/** Takes an asset out of the books, with its profit or loss. */
export function LeavingDialog({
  asset,
  onClose,
}: {
  asset: AssetQuery["asset"]
  onClose: () => void
}) {
  const { settings } = useWorkspace()
  const [how, setHow] = useState<(typeof LEAVING)[number]>("invoiced")
  const [date, setDate] = useState(todayInIndia)
  const [price, setPrice] = useState("")
  const [accountId, setAccountId] = useState("")
  const [problem, setProblem] = useState<{ field: string; message: string } | null>(null)
  const leave = useChange(TakeOutAssetDocument, "Taken out of the books")
  const problemOf = (field: string) =>
    problem?.field === field && <FieldError>{problem.message}</FieldError>

  const save = () => {
    const checked = leavingSchema.safeParse({
      date,
      how,
      price: how === "scrapped" || price.trim() === "" ? 0 : (parseRupees(price) ?? NaN),
      accountId: how === "money" ? accountId || null : null,
    })
    if (!checked.success) {
      const [{ path, message }] = checked.error.issues
      return setProblem({ field: String(path[0]), message })
    }
    setProblem(null)
    leave.mutate(
      { at: settings.at, id: asset.id, values: checked.data },
      { onSuccess: onClose }
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Sell or throw away {asset.name}</DialogTitle>
          <DialogDescription>
            Depreciation is booked until this day. What is left after the price is your
            profit or loss.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field>
            <FieldLabel>What happened</FieldLabel>
            <Choice
              label="What happened"
              value={how}
              onChange={(value) => setHow(value as typeof how)}
              options={(["invoiced", "money", "scrapped"] as const).map((value) => ({
                value,
                label: LEAVING_LABELS[value],
              }))}
            />
            {how === "invoiced" && (
              <FieldDescription>
                Write the invoice first, with &ldquo;Add another charge&rdquo;. Its price
                then moves from your sales to this asset.
              </FieldDescription>
            )}
            {how === "money" && (
              <FieldDescription>
                With a GST number you mostly need an invoice. Ask your accountant.
              </FieldDescription>
            )}
          </Field>
          <Field data-invalid={problem?.field === "date"}>
            <FieldLabel htmlFor="leaving-date">Date</FieldLabel>
            <Input
              id="leaving-date"
              type="date"
              max={todayInIndia()}
              value={date}
              onChange={(event) => {
                setDate(event.target.value)
                setProblem(null)
              }}
            />
            {problemOf("date")}
          </Field>
          {how !== "scrapped" && (
            <Field data-invalid={problem?.field === "price"}>
              <FieldLabel htmlFor="leaving-price">
                {how === "invoiced" ? "Price without GST" : "Price"}
              </FieldLabel>
              <Input
                id="leaving-price"
                inputMode="decimal"
                autoComplete="off"
                value={price}
                onChange={(event) => {
                  setPrice(event.target.value)
                  setProblem(null)
                }}
              />
              {problemOf("price")}
            </Field>
          )}
          {how === "money" && (
            <MoneyAccountField
              label="Money came into"
              value={accountId}
              onChange={setAccountId}
            />
          )}
          {problemOf("accountId")}
        </div>
        <DialogFooter>
          <SubmitButton
            type="button"
            size="default"
            pending={leave.isPending}
            onClick={save}
          >
            Take it out of the books
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
