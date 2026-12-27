"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { formatMonth } from "@/shared/dates"
import type { TaxAmounts } from "@/shared/gst-returns/set-off"
import { parseRupees, toRupeesText } from "@/shared/money"

const TAXES = [
  { key: "igst", label: "IGST" },
  { key: "cgst", label: "CGST" },
  { key: "sgst", label: "SGST" },
] as const

/** The credit a business already has on the portal when it makes its first return here. */
export function CreditFields({
  month,
  opening,
  onChange,
}: {
  month: string
  opening: TaxAmounts
  onChange: (opening: TaxAmounts) => void
}) {
  const [typed, setTyped] = useState({
    igst: toRupeesText(opening.igst),
    cgst: toRupeesText(opening.cgst),
    sgst: toRupeesText(opening.sgst),
  })
  const read = (text: string) => (text.trim() === "" ? 0 : parseRupees(text))
  const amounts = {
    igst: read(typed.igst),
    cgst: read(typed.cgst),
    sgst: read(typed.sgst),
  }
  const isWrong = Object.values(amounts).includes(null)
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (!isWrong) onChange(amounts as TaxAmounts)
      }}
    >
      <h2 className="font-semibold tracking-tight">
        Credit left before {formatMonth(month)}
      </h2>
      <p className="mb-3 max-w-prose text-sm text-muted-foreground">
        No return of the month before is filed here, so please copy the credit balance
        from the portal. The next months take it over by themselves.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        {TAXES.map(({ key, label }) => (
          <Field key={key} className="w-36" data-invalid={amounts[key] === null}>
            <FieldLabel htmlFor={`opening-${key}`}>{label} (₹)</FieldLabel>
            <Input
              id={`opening-${key}`}
              inputMode="decimal"
              placeholder="0"
              aria-invalid={amounts[key] === null}
              value={typed[key]}
              onChange={(event) => setTyped({ ...typed, [key]: event.target.value })}
            />
          </Field>
        ))}
        <Button type="submit" variant="outline" disabled={isWrong}>
          Use this credit
        </Button>
      </div>
      {isWrong && <FieldError>Use numbers, such as 1500.50.</FieldError>}
    </form>
  )
}
