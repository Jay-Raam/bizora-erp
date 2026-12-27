import type { LucideIcon } from "lucide-react"
import type { FieldError as FormFieldError, UseFormRegisterReturn } from "react-hook-form"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"

/** A round box with its icon in front. The label is read out, and shown inside as a hint. */
export function AuthField({
  icon: Icon,
  label,
  registration,
  error,
  ...input
}: {
  icon: LucideIcon
  label: string
  registration: UseFormRegisterReturn
  error?: FormFieldError
} & React.ComponentProps<typeof InputGroupInput>) {
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor={registration.name} className="sr-only">
        {label}
      </FieldLabel>
      <InputGroup className="h-14 rounded-full border-transparent bg-(--auth-field) drop-shadow-sm dark:bg-(--auth-field)">
        <InputGroupAddon className="h-full w-18 justify-center border-r pl-2 [&>svg:not([class*='size-'])]:size-5">
          <Icon aria-hidden />
        </InputGroupAddon>
        <InputGroupInput
          id={registration.name}
          placeholder={label}
          aria-invalid={!!error}
          className="h-full px-5!"
          {...input}
          {...registration}
        />
      </InputGroup>
      <FieldError errors={[error]} />
    </Field>
  )
}
