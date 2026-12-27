import type { FieldError as FormFieldError, UseFormRegisterReturn } from "react-hook-form"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

/** One labelled text box with its hint and error. */
export function TextField({
  label,
  registration,
  error,
  hint,
  action,
  className,
  ...input
}: {
  label: string
  registration: UseFormRegisterReturn
  error?: FormFieldError
  hint?: string
  /** A link shown beside the label. */
  action?: React.ReactNode
} & React.ComponentProps<typeof Input>) {
  // Given when the same form stands more than once on a page.
  const id = input.id ?? registration.name
  return (
    <Field data-invalid={!!error} className={className}>
      <div className="flex items-center justify-between">
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        {action}
      </div>
      <Input
        className="h-9 bg-background"
        aria-invalid={!!error}
        {...input}
        id={id}
        {...registration}
      />
      {hint && <FieldDescription>{hint}</FieldDescription>}
      <FieldError errors={[error]} />
    </Field>
  )
}
