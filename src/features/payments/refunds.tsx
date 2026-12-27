"use client"

import { useState } from "react"
import { ConfirmButton } from "@/components/common/confirm-button"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AccountChoicesDocument,
  CancelRefundDocument,
  RefundAdvanceDocument,
  type PaymentQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate, todayInIndia } from "@/shared/dates"
import { formatMoney, parseRupees, toRupeesText } from "@/shared/money"
import type { Side } from "@/shared/trade/document-kinds"

type Payment = PaymentQuery["payment"]

/** What was given back of an advance, and giving back more of it. */
export function Refunds({ side, payment }: { side: Side; payment: Payment }) {
  const { settings, branches } = useWorkspace()
  const [open, setOpen] = useState(false)
  const cancel = useChange(CancelRefundDocument, "Refund cancelled")
  const slug = branches.find((branch) => branch.name === payment.branch)?.slug
  // A customer is paid back, which needs the same trust as approving a payment.
  const may =
    slug !== undefined &&
    settings.can(side === "sales" ? "payment.approve" : "receipt.add", slug)
  const left = payment.amount - payment.used
  const label = side === "sales" ? "Refund the advance" : "The vendor paid it back"
  // All of it was given back, so the form is done with. It must not reappear when a refund is cancelled.
  if (open && left === 0) setOpen(false)

  if (payment.refunds.length === 0 && (!may || payment.status !== "posted" || !left))
    return null
  return (
    <div className="flex flex-col gap-3">
      {payment.refunds.length > 0 && (
        <ul className="flex flex-col divide-y border-y text-sm">
          {payment.refunds.map((refund) => (
            <li key={refund.id} className="flex items-center justify-between gap-4 py-2">
              <span className="font-medium">Refunded {formatDate(refund.date)}</span>
              <span className="flex items-center gap-2">
                <span
                  className={refund.cancelled ? "text-muted-foreground line-through" : ""}
                >
                  {formatMoney(refund.amount)}
                </span>
                {may && !refund.cancelled && (
                  <ConfirmButton
                    label="Cancel"
                    title="Cancel this refund?"
                    description="The advance is free to use again."
                    confirmLabel="Cancel refund"
                    disabled={cancel.isPending}
                    onConfirm={() => cancel.mutate({ at: settings.at, id: refund.id })}
                  />
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {may && payment.status === "posted" && left > 0 && !open && (
        <Button variant="outline" className="self-start" onClick={() => setOpen(true)}>
          {label}
        </Button>
      )}
      {open && payment.status === "posted" && left > 0 && (
        <RefundForm paymentId={payment.id} left={left} onDone={() => setOpen(false)} />
      )}
    </div>
  )
}

function RefundForm({
  paymentId,
  left,
  onDone,
}: {
  paymentId: string
  left: number
  onDone: () => void
}) {
  const { settings } = useWorkspace()
  const money = useApi(AccountChoicesDocument, { at: settings.at, purpose: "money" })
  const [amount, setAmount] = useState(() => toRupeesText(left))
  const [date, setDate] = useState(todayInIndia)
  const [accountId, setAccountId] = useState("")
  const refund = useChange(RefundAdvanceDocument, "Refund recorded")
  const paise = parseRupees(amount)

  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4">
      <Field>
        <FieldLabel htmlFor="refund-amount">Amount (₹)</FieldLabel>
        <Input
          id="refund-amount"
          inputMode="decimal"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="refund-account">Cash or bank account</FieldLabel>
        <NativeSelect
          id="refund-account"
          className="w-full"
          value={accountId}
          onChange={(event) => setAccountId(event.target.value)}
        >
          <NativeSelectOption value="">Choose</NativeSelectOption>
          {(money.data?.accountChoices ?? []).map((account) => (
            <NativeSelectOption key={account.id} value={account.id}>
              {account.name}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      <Field>
        <FieldLabel htmlFor="refund-date">Date</FieldLabel>
        <Input
          id="refund-date"
          type="date"
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
      </Field>
      <SubmitButton
        type="button"
        size="default"
        className="self-start"
        pending={refund.isPending}
        disabled={refund.isPending || !paise || !accountId || !date}
        onClick={() =>
          refund.mutate(
            { at: settings.at, paymentId, amount: paise!, date, accountId },
            { onSuccess: onDone }
          )
        }
      >
        Record refund
      </SubmitButton>
    </div>
  )
}
