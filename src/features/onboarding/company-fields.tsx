"use client"

import { useState } from "react"
import { useFormContext } from "react-hook-form"
import { ContextField } from "@/components/common/context-field"
import { SelectField } from "@/components/common/select-field"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import { STATES } from "@/shared/india"
import { COMPANY_SIZES, type CompanyFormInput } from "@/shared/onboarding/company.schema"

const STATE_OPTIONS = STATES.map((state) => ({ value: state.code, label: state.name }))
const SIZE_OPTIONS = COMPANY_SIZES.map((size) => ({
  value: size,
  label: size === "500+" ? "More than 500" : size,
}))

/** What a company tells about itself when it asks to join. Held under "company" in the form. */
export function CompanyFields() {
  const { control, setValue, getValues } = useFormContext<{
    company: CompanyFormInput
  }>()
  const [hasGst, setHasGst] = useState(() => getValues("company.gstin") !== "")
  return (
    <FieldSet>
      <FieldLegend>Your organisation</FieldLegend>
      <ContextField
        name="company.name"
        label="Organisation name"
        autoComplete="organization"
      />
      <ContextField
        name="company.line1"
        label="Street address"
        autoComplete="street-address"
      />
      <div className="grid gap-5 sm:grid-cols-[1fr_8rem]">
        <ContextField name="company.city" label="City" autoComplete="address-level2" />
        <ContextField
          name="company.pin"
          label="PIN code"
          inputMode="numeric"
          autoComplete="postal-code"
        />
      </div>
      <SelectField
        control={control}
        name="company.stateCode"
        label="State"
        position="popper"
        options={STATE_OPTIONS}
      />
      <Field orientation="horizontal">
        <Checkbox
          id="has-gst"
          checked={hasGst}
          onCheckedChange={(checked) => {
            setHasGst(checked === true)
            if (checked !== true) setValue("company.gstin", "")
          }}
        />
        <FieldLabel htmlFor="has-gst" className="font-normal">
          We are registered for GST
        </FieldLabel>
      </Field>
      {hasGst && (
        <ContextField
          name="company.gstin"
          label="GSTIN"
          className="[&_input]:uppercase"
        />
      )}
      <SelectField
        control={control}
        name="company.size"
        label="Number of employees"
        position="popper"
        options={SIZE_OPTIONS}
      />
      <ContextField
        name="company.profit"
        label="Yearly profit in rupees (optional)"
        inputMode="decimal"
        hint="Only the admin who reviews your request sees this."
      />
    </FieldSet>
  )
}
