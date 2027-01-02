"use client"

import { useState } from "react"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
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
import { Choice } from "@/features/settings/choice"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { RecordDeductionDocument } from "@/graphql/generated/graphql"
import { useChange } from "@/lib/use-change"
import { todayInIndia } from "@/shared/dates"
import { formatRate } from "@/shared/gst"
import { formatMoney, parseRupees, percentOf, toRupeesText } from "@/shared/money"
import { deductionSchema, TDS_RATES, type DeductionKind } from "@/shared/trade/deduction"
import type { TradeDocument } from "./document-page"

/** Closes an invoice that no more money will come for: TDS held back, or a bad debt. */
export function WithoutMoney({ document }: { document: TradeDocument }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Close without money
      </Button>
      {open && <WithoutMoneyDialog document={document} onClose={() => setOpen(false)} />}
    </>
  )
}

function WithoutMoneyDialog({
  document,
  onClose,
}: {
  document: TradeDocument
  onClose: () => void
}) {
  const { settings, branches } = useWorkspace()
  const open = document.total - document.settled
  const slug = branches.find((branch) => branch.id === document.branchId)?.slug
  // Giving up money takes the same trust as approving a payment.
  const mayGiveUp = slug !== undefined && settings.can("payment.approve", slug)
  const [kind, setKind] = useState<DeductionKind>("tds")
  const [amount, setAmount] = useState("")
  const [date, setDate] = useState(todayInIndia)
  const [note, setNote] = useState("")
  const [problem, setProblem] = useState<{ field: string; message: string } | null>(null)
  const save = useChange(RecordDeductionDocument, "The invoice is settled by this much")

  const box = (
    field: string,
    label: string,
    value: string,
    onChange: (value: string) => void,
    input: React.ComponentProps<typeof Input> = {}
  ) => (
    <Field data-invalid={problem?.field === field}>
      <FieldLabel htmlFor={`deduction-${field}`}>{label}</FieldLabel>
      <Input
        id={`deduction-${field}`}
        autoComplete="off"
        value={value}
        aria-invalid={problem?.field === field}
        onChange={(event) => {
          onChange(event.target.value)
          setProblem(null)
        }}
        {...input}
      />
      {problem?.field === field && <FieldError>{problem.message}</FieldError>}
    </Field>
  )

  const submit = () => {
    const checked = deductionSchema.safeParse({
      kind,
      date,
      amount: parseRupees(amount) ?? Number.NaN,
      note,
    })
    if (!checked.success) {
      const [{ path, message }] = checked.error.issues
      return setProblem({ field: String(path[0]), message })
    }
    if (checked.data.amount > open)
      return setProblem({
        field: "amount",
        message: `Only ${formatMoney(open)} is still open.`,
      })
    save.mutate(
      { at: settings.at, documentId: document.id, values: checked.data },
      { onSuccess: onClose }
    )
  }

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Close without money</DialogTitle>
          <DialogDescription>
            {formatMoney(open)} of {document.number} is open. This settles it, or a part
            of it, although nothing came into your bank.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <Field>
            <FieldLabel>Why</FieldLabel>
            <Choice
              label="Why"
              value={kind}
              onChange={(value) => {
                setKind(value as DeductionKind)
                setAmount(value === "badDebt" ? toRupeesText(open) : "")
                setProblem(null)
              }}
              options={[
                { value: "tds", label: "The customer held back TDS" },
                ...(mayGiveUp
                  ? [{ value: "badDebt", label: "They will never pay it (bad debt)" }]
                  : []),
              ]}
            />
            <FieldDescription>
              {kind === "tds"
                ? "They paid it to the government in your name. You claim it with your income tax."
                : "It becomes an expense. The GST you paid on it does not come back."}
            </FieldDescription>
          </Field>
          <div className="flex flex-col gap-2">
            {box("amount", "Amount (₹)", amount, setAmount, { inputMode: "decimal" })}
            {kind === "tds" && (
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                Of {formatMoney(document.taxable)} before GST:
                {TDS_RATES.map((rate) => (
                  <Button
                    key={rate}
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setAmount(toRupeesText(percentOf(document.taxable, rate)))
                      setProblem(null)
                    }}
                  >
                    {formatRate(rate)}
                  </Button>
                ))}
              </div>
            )}
          </div>
          {box("date", "Date", date, setDate, { type: "date" })}
          {box(
            "note",
            kind === "badDebt" ? "Why it will not come" : "Note",
            note,
            setNote
          )}
        </div>
        <DialogFooter>
          <SubmitButton
            type="button"
            size="default"
            pending={save.isPending}
            onClick={submit}
          >
            {kind === "tds" ? "Note the TDS" : "Write it off"}
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
