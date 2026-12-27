"use client"

import { get, useFormContext, useFormState, type FieldError } from "react-hook-form"
import type { Input } from "@/components/ui/input"
import { TextAreaField } from "./text-area-field"
import { TextField } from "./text-field"

/** A text box of the form around it, found by its name, such as "profile.address.city". */
export function ContextField({
  name,
  label,
  long = false,
  ...more
}: {
  name: string
  label: string
  /** For a few sentences instead of a few words. */
  long?: boolean
  hint?: string
} & Omit<React.ComponentProps<typeof Input>, "name">) {
  const { register, control } = useFormContext()
  const { errors } = useFormState({ control, name })
  const error = get(errors, name) as FieldError | undefined
  if (long)
    return (
      <TextAreaField
        label={label}
        registration={register(name)}
        error={error}
        hint={more.hint}
        disabled={more.disabled}
      />
    )
  return <TextField label={label} registration={register(name)} error={error} {...more} />
}
