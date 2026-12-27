"use client"

import {
  Controller,
  get,
  useFormState,
  type Control,
  type FieldError as FieldErrorType,
  type FieldValues,
  type Path,
} from "react-hook-form"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

/** One labelled choice from a short list. */
export function SelectField<Values extends FieldValues, Output>({
  control,
  name,
  label,
  options,
  placeholder = "Choose",
  hint,
  className,
  onPick,
  emptyValue,
  position,
}: {
  control: Control<Values, unknown, Output>
  name: Path<Values>
  label: string
  options: { value: string; label: string }[]
  placeholder?: string
  hint?: string
  className?: string
  /** The option that stands for "", because a Select cannot have an empty value itself. */
  emptyValue?: string
  /** "popper" opens above or below, whichever has room. For a long list low on a page. */
  position?: "popper"
  /** For changing another field along with this one. */
  onPick?: (value: string) => void
}) {
  const { errors } = useFormState({ control, name })
  const error = get(errors, name) as FieldErrorType | undefined
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <Field data-invalid={!!error} className={className}>
          <FieldLabel htmlFor={name}>{label}</FieldLabel>
          <Select
            value={field.value === "" && emptyValue ? emptyValue : field.value}
            onValueChange={(picked) => {
              const value = picked === emptyValue ? "" : picked
              field.onChange(value)
              onPick?.(value)
            }}
          >
            <SelectTrigger id={name} className="w-full" aria-invalid={!!error}>
              <SelectValue placeholder={placeholder} />
            </SelectTrigger>
            <SelectContent position={position}>
              {options.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {hint && <FieldDescription>{hint}</FieldDescription>}
          <FieldError errors={[error]} />
        </Field>
      )}
    />
  )
}
