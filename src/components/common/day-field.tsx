import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"

/** A date above a report. Ignores half-typed dates, so the report never loads for nonsense. */
export function DayField({
  id,
  label,
  value,
  onChange,
}: {
  id: string
  label: string
  value: string
  onChange: (day: string) => void
}) {
  return (
    <Field className="w-40">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        type="date"
        defaultValue={value}
        onChange={(event) => event.target.value && onChange(event.target.value)}
      />
    </Field>
  )
}
