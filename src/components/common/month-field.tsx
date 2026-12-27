import { Field, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { addMonths, formatMonth, todayInIndia } from "@/shared/dates"

const MONTHS = 24

/** Chooses one of the last two years' months, such as "2026-12". */
export function MonthField({
  month,
  onChange,
}: {
  month: string
  onChange: (month: string) => void
}) {
  const thisMonth = `${todayInIndia().slice(0, 7)}-01`
  const months = Array.from({ length: MONTHS }, (_, index) =>
    addMonths(thisMonth, -index).slice(0, 7)
  )
  if (!months.includes(month)) months.push(month)
  return (
    <Field className="w-48">
      <FieldLabel htmlFor="month">Month</FieldLabel>
      <Select value={month} onValueChange={onChange}>
        <SelectTrigger id="month" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {months.map((entry) => (
            <SelectItem key={entry} value={entry}>
              {formatMonth(entry)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}
