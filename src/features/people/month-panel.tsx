"use client"

import { useState } from "react"
import { LoadError } from "@/components/common/load-error"
import { MonthField } from "@/components/common/month-field"
import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import { DayDialog } from "./day-dialog"
import { MonthCalendar, type Day, type Month } from "./month-calendar"

/** One person's month. Without an employee it is one's own. */
export function MonthPanel({
  month,
  onMonth,
  data,
  isPending,
  error,
  onRetry,
  employee,
}: {
  month: string
  onMonth: (month: string) => void
  data: Month | undefined
  isPending: boolean
  error: unknown
  onRetry: () => void
  employee?: { id: string; name: string }
}) {
  const [open, setOpen] = useState<Day | null>(null)
  return (
    <section>
      <div className="mb-4 flex items-end justify-between gap-4">
        <MonthField month={month} onChange={onMonth} />
        {data?.closed && <Badge variant="secondary">Closed</Badge>}
      </div>
      {isPending && <Skeleton className="h-80" />}
      {Boolean(error) && <LoadError error={error} onRetry={onRetry} />}
      {data && <MonthCalendar month={month} data={data} onOpen={setOpen} />}
      {open && (
        <DayDialog
          day={open}
          name={employee?.name}
          employeeId={employee?.id}
          mayCorrect={!data?.closed}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  )
}
