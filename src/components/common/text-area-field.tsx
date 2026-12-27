import type { FieldError as FormFieldError, UseFormRegisterReturn } from "react-hook-form"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"

/** One labelled box for longer text, with its hint and error. */
export function TextAreaField({
  label,
  registration,
  error,
  hint,
  ...input
}: {
  label: string
  registration: UseFormRegisterReturn
  error?: FormFieldError
  hint?: string
} & React.ComponentProps<typeof Textarea>) {
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={registration.name}>{label}</FieldLabel>
      <Textarea
        id={registration.name}
        className="bg-background"
        aria-invalid={!!error}
        {...input}
        {...registration}
      />
      {hint && <FieldDescription>{hint}</FieldDescription>}
      <FieldError errors={[error]} />
    </Field>
  )
}
