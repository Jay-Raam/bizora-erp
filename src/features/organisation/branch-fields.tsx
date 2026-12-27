"use client"

import { Controller, useFormState, type UseFormReturn } from "react-hook-form"
import { TextField } from "@/components/common/text-field"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { STATES } from "@/shared/india"
import type { BranchValues } from "@/shared/organisation/organisation.schema"

/** Works inside any form that holds a branch under the name "branch". */
export function BranchFields({
  form,
  codeReadOnly = false,
}: {
  form: UseFormReturn<{ branch: BranchValues }>
  /** The code is already printed on documents, so it cannot change later. */
  codeReadOnly?: boolean
}) {
  // Subscribes here. Reading errors from the `form` prop would miss updates, because the prop stays the same.
  const errors = useFormState({ control: form.control }).errors.branch ?? {}
  return (
    <div className="grid gap-5 sm:grid-cols-[1fr_7rem]">
      <TextField
        label="Branch name"
        placeholder="Chennai"
        registration={form.register("branch.name")}
        error={errors.name}
      />
      <TextField
        label="Code"
        placeholder="CHN"
        readOnly={codeReadOnly}
        registration={form.register("branch.code")}
        error={errors.code}
      />
      <Controller
        control={form.control}
        name="branch.stateCode"
        render={({ field }) => (
          <Field data-invalid={!!errors.stateCode} className="sm:col-span-2">
            <FieldLabel htmlFor="state">State</FieldLabel>
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger
                id="state"
                className="w-full"
                aria-invalid={!!errors.stateCode}
              >
                <SelectValue placeholder="Choose a state" />
              </SelectTrigger>
              <SelectContent>
                {STATES.map((state) => (
                  <SelectItem key={state.code} value={state.code}>
                    {state.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError errors={[errors.stateCode]} />
          </Field>
        )}
      />
      <TextField
        className="sm:col-span-2"
        label="GSTIN"
        hint="Leave empty if this branch is not registered yet."
        registration={form.register("branch.gstin")}
        error={errors.gstin}
      />
      <TextField
        className="sm:col-span-2"
        label="Address"
        hint="Printed on invoices."
        registration={form.register("branch.address")}
        error={errors.address}
      />
      <div className="grid gap-5 sm:col-span-2 sm:grid-cols-2">
        <TextField
          label="Branch phone"
          type="tel"
          registration={form.register("branch.phone")}
          error={errors.phone}
        />
        <TextField
          label="Person to ask for"
          registration={form.register("branch.contact")}
          error={errors.contact}
        />
      </div>
    </div>
  )
}
