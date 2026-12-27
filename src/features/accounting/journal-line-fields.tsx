"use client"

import { Trash2Icon } from "lucide-react"
import { Controller, useFormContext, useFormState } from "react-hook-form"
import { SearchSelect } from "@/components/common/search-select"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@/components/ui/input-group"
import type { AccountsQuery } from "@/graphql/generated/graphql"
import type { JournalFormInput } from "@/shared/accounting/journal.schema"

export function JournalLineFields({
  index,
  locked,
  accounts,
  onRemove,
}: {
  index: number
  locked: boolean
  accounts: AccountsQuery["accounts"]
  onRemove?: () => void
}) {
  const { control, register, setValue } = useFormContext<JournalFormInput>()
  const errors = useFormState({ control }).errors.lines?.[index]
  const open = accounts.filter((account) => !account.closed)

  /** An amount belongs on one side, so typing on one clears the other. */
  const amount = (side: "debit" | "credit", other: "debit" | "credit") =>
    register(`lines.${index}.${side}`, {
      onChange: (event: { target: { value: string } }) => {
        if (event.target.value !== "") setValue(`lines.${index}.${other}`, "")
      },
    })

  return (
    <div className="grid grid-cols-2 gap-3 py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_9.5rem_9.5rem_2rem]">
      <Controller
        control={control}
        name={`lines.${index}.accountId`}
        render={({ field }) => (
          <Field data-invalid={!!errors?.accountId} className="col-span-2 md:col-span-1">
            <FieldLabel htmlFor={`account-${index}`}>Account</FieldLabel>
            {locked ? (
              <Input
                id={`account-${index}`}
                readOnly
                value={accounts.find((account) => account.id === field.value)?.name ?? ""}
              />
            ) : (
              <SearchSelect
                id={`account-${index}`}
                options={open}
                value={field.value}
                onChange={(account) => field.onChange(account?.id ?? "")}
                detail={(account) => account.code}
                placeholder="Search accounts"
                emptyText="No open account with that name."
                invalid={!!errors?.accountId}
              />
            )}
            <FieldError errors={[errors?.accountId]} />
          </Field>
        )}
      />
      <Field data-invalid={!!errors?.note} className="col-span-2 md:col-span-1">
        <FieldLabel htmlFor={`note-${index}`}>Note</FieldLabel>
        <Input
          id={`note-${index}`}
          readOnly={locked}
          {...register(`lines.${index}.note`)}
        />
        <FieldError errors={[errors?.note]} />
      </Field>
      {(["debit", "credit"] as const).map((side) => (
        <Field key={side} data-invalid={!!errors?.[side]}>
          <FieldLabel htmlFor={`${side}-${index}`}>
            {side === "debit" ? "Debit" : "Credit"}
          </FieldLabel>
          <InputGroup>
            <InputGroupAddon>
              <InputGroupText>₹</InputGroupText>
            </InputGroupAddon>
            <InputGroupInput
              id={`${side}-${index}`}
              inputMode="decimal"
              autoComplete="off"
              className="text-right"
              readOnly={locked}
              aria-invalid={!!errors?.[side]}
              {...amount(side, side === "debit" ? "credit" : "debit")}
            />
          </InputGroup>
          <FieldError errors={[errors?.[side]]} />
        </Field>
      ))}
      <div className="col-span-2 flex justify-end md:col-span-1 md:pt-6.5">
        {!locked && onRemove && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove line ${index + 1}`}
            onClick={onRemove}
          >
            <Trash2Icon />
          </Button>
        )}
      </div>
    </div>
  )
}
