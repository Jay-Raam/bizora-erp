"use client"

import { Calendar } from "@/components/ui/calendar"
import type { DayKind, EmployeeAttendanceQuery } from "@/graphql/generated/graphql"
import { cn } from "@/lib/utils"
import { todayInIndia, type IsoDate } from "@/shared/dates"
import { formatLength } from "@/shared/people/clock"
import { DAY_KINDS } from "@/shared/people/day"
import { formatDays } from "@/shared/people/half-days"

export type Month = EmployeeAttendanceQuery["employeeAttendance"]
export type Day = Month["days"][number]

/** One look for each kind of day, in the calendar, in the big sheet and in the legend. */
export const DAY_STYLE: Record<DayKind, string> = {
  present: "bg-primary/12",
  late: "bg-due/18 text-due font-semibold",
  half: "bg-linear-to-br from-primary/20 from-50% to-destructive/15 to-50%",
  leave: "bg-money-out/15 font-semibold",
  absent: "bg-destructive/15 text-destructive font-semibold",
  holiday: "border border-dashed border-foreground/50",
  off: "text-muted-foreground",
  missing: "border-2 border-due text-due font-semibold",
  open: "",
}
/** So that nobody has to tell the days apart by colour alone. */
export const DAY_MARK: Record<DayKind, string> = {
  present: "P",
  late: "La",
  half: "½",
  leave: "Le",
  absent: "A",
  holiday: "H",
  off: "–",
  missing: "?",
  open: "",
}
const LEGEND: DayKind[] = [
  "present",
  "late",
  "half",
  "leave",
  "absent",
  "missing",
  "holiday",
]

/** The calendar works in local time, so build local dates from plain ones. */
function toLocalDate(date: IsoDate): Date {
  const [year, month, day] = date.split("-").map(Number)
  return new Date(year, month - 1, day)
}
const toIsoDate = (date: Date): IsoDate =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-")

/** A month with its days in colour. Choosing a day opens it. */
export function MonthCalendar({
  month,
  data,
  onOpen,
}: {
  month: string
  data: Month
  onOpen: (day: Day) => void
}) {
  const datesOf = (kind: DayKind) =>
    data.days.filter((day) => day.kind === kind).map((day) => toLocalDate(day.date))
  const { totals } = data
  return (
    <div>
      <Calendar
        key={month}
        className="w-full rounded-xl border p-3"
        classNames={{
          root: "w-full",
          week: "mt-1 flex w-full gap-1",
          day: "flex h-10 flex-1 items-center justify-center rounded-md text-sm",
          day_button: "size-full rounded-md",
          today: "underline decoration-2 underline-offset-4",
        }}
        weekStartsOn={1}
        month={toLocalDate(`${month}-01`)}
        today={toLocalDate(todayInIndia())}
        hideNavigation
        showOutsideDays={false}
        disabled={(date) => !data.days.some((day) => day.date === toIsoDate(date))}
        onDayClick={(date) => {
          const day = data.days.find((entry) => entry.date === toIsoDate(date))
          if (day) onOpen(day)
        }}
        modifiers={Object.fromEntries(LEGEND.map((kind) => [kind, datesOf(kind)]))}
        modifiersClassNames={DAY_STYLE}
      />
      <Legend days={data.days} />
      <p className="mt-3 text-sm text-muted-foreground">
        {formatDays(totals.present)} present, {formatDays(totals.leave)} of leave,{" "}
        {formatDays(totals.absent)} absent
        {totals.overtimeMinutes > 0 &&
          `, ${formatLength(totals.overtimeMinutes)} overtime`}
      </p>
    </div>
  )
}

export function Legend({
  days,
  marks = false,
  className,
}: {
  days: Day[]
  /** Shows the letters of the big sheet too. */
  marks?: boolean
  className?: string
}) {
  return (
    <ul
      className={cn(
        "mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-muted-foreground",
        className
      )}
    >
      {LEGEND.filter((kind) => days.some((day) => day.kind === kind)).map((kind) => (
        <li key={kind} className="flex items-center gap-2">
          <span
            className={cn(
              "grid h-5 min-w-5 place-items-center rounded-sm text-xs",
              DAY_STYLE[kind]
            )}
            aria-hidden
          >
            {marks && DAY_MARK[kind]}
          </span>
          {DAY_KINDS[kind]} {days.filter((day) => day.kind === kind).length}
        </li>
      ))}
    </ul>
  )
}
