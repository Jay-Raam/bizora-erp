"use client"

import { DayField } from "@/components/common/day-field"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  addDays,
  addMonths,
  endOfMonth,
  startOfFinancialYear,
  startOfMonth,
  todayInIndia,
  yearBefore,
  type Period,
} from "@/shared/dates"

/** Periods people ask for most. The financial year starts in April, and so do its quarters. */
function presets(): { label: string; period: Period }[] {
  const today = todayInIndia()
  const month = { from: startOfMonth(today), to: endOfMonth(today) }
  const lastMonth = startOfMonth(addMonths(today, -1))
  const monthInQuarter = (Number(today.slice(5, 7)) - 1) % 3
  const quarter = startOfMonth(addMonths(today, -monthInQuarter))
  const yearStart = startOfFinancialYear(today)
  const year = { from: yearStart, to: addDays(addMonths(yearStart, 12), -1) }
  return [
    { label: "This month", period: month },
    { label: "Last month", period: { from: lastMonth, to: endOfMonth(lastMonth) } },
    {
      label: "This quarter",
      period: { from: quarter, to: endOfMonth(addMonths(quarter, 2)) },
    },
    { label: "This financial year", period: year },
    { label: "Last financial year", period: yearBefore(year) },
  ]
}

export const defaultPeriod = (usual?: "month" | "lastMonth"): Period =>
  presets()[usual ? { month: 0, lastMonth: 1 }[usual] : 3].period

export function PeriodField({
  period,
  onChange,
}: {
  period: Period
  onChange: (period: Period) => void
}) {
  const options = presets()
  const chosen = options.find(
    (option) => option.period.from === period.from && option.period.to === period.to
  )
  return (
    <>
      <Field className="w-48">
        <FieldLabel htmlFor="period">Period</FieldLabel>
        <Select
          value={chosen?.label ?? "own"}
          onValueChange={(label) => {
            const option = options.find((entry) => entry.label === label)
            if (option) onChange(option.period)
          }}
        >
          <SelectTrigger id="period" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map(({ label }) => (
              <SelectItem key={label} value={label}>
                {label}
              </SelectItem>
            ))}
            {!chosen && <SelectItem value="own">Own dates</SelectItem>}
          </SelectContent>
        </Select>
      </Field>
      {/* New keys, because these boxes keep what was typed until the period changes from outside. */}
      <DayField
        key={`from ${period.from}`}
        id="from"
        label="From"
        value={period.from}
        onChange={(from) => onChange({ ...period, from })}
      />
      <DayField
        key={`to ${period.to}`}
        id="to"
        label="To"
        value={period.to}
        onChange={(to) => onChange({ ...period, to })}
      />
    </>
  )
}
