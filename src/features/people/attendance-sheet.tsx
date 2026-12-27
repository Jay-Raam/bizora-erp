"use client"

import Link from "next/link"
import { DividedList } from "@/components/common/divided-list"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useWorkspace } from "@/features/workspace/workspace-context"
import type { AttendanceSheetQuery } from "@/graphql/generated/graphql"
import { cn } from "@/lib/utils"
import { endOfMonth, formatDayMonth, todayInIndia } from "@/shared/dates"
import { DAY_KINDS } from "@/shared/people/day"
import { formatDays } from "@/shared/people/half-days"
import { DAY_MARK, DAY_STYLE, Legend, type Day } from "./month-calendar"

export type SheetRow = AttendanceSheetQuery["attendanceSheet"]["rows"][number]
type Props = { rows: SheetRow[]; onOpen: (person: SheetRow, day: Day) => void }

/** Everyone's month: one row for each person with a cell for each day, or a list on phones. */
export function AttendanceSheet({ month, ...props }: Props & { month: string }) {
  return (
    <>
      <div className="hidden md:block">
        <WideSheet month={month} {...props} />
        <Legend marks days={props.rows.flatMap((row) => row.days)} />
      </div>
      <CompactSheet rows={props.rows} />
    </>
  )
}

const WEEKDAY = ["S", "M", "T", "W", "T", "F", "S"]
const TOTALS = ["Present", "Leave", "Absent"]

function WideSheet({ month, rows, onOpen }: Props & { month: string }) {
  const { basePath } = useWorkspace()
  const today = todayInIndia()
  const count = Number(endOfMonth(`${month}-01`).slice(8))
  const dates = Array.from(
    { length: count },
    (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`
  )
  return (
    <div className="overflow-hidden rounded-xl border">
      <Table className="border-separate border-spacing-0">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="sticky left-0 z-10 min-w-44 rounded-tl-xl border-r bg-background">
              Employee
            </TableHead>
            {dates.map((date) => (
              <TableHead
                key={date}
                className={cn(
                  "h-12 px-0.5 text-center text-xs font-normal",
                  date === today && "font-semibold text-primary"
                )}
              >
                <span className="block text-muted-foreground">
                  {WEEKDAY[new Date(date).getUTCDay()]}
                </span>
                {Number(date.slice(8))}
              </TableHead>
            ))}
            {TOTALS.map((total) => (
              <TableHead key={total} className="px-3 text-right">
                {total}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const byDate = new Map(row.days.map((day) => [day.date, day]))
            return (
              <TableRow key={row.id} className="group">
                <TableCell className="sticky left-0 z-10 max-w-52 truncate border-t border-r bg-background font-medium group-hover:bg-muted">
                  <Link
                    href={`${basePath}/people/employees/${row.id}`}
                    className="underline-offset-4 hover:underline"
                  >
                    {row.name}
                  </Link>
                </TableCell>
                {dates.map((date) => {
                  const day = byDate.get(date)
                  return (
                    <TableCell key={date} className="border-t px-0.5 py-1 text-center">
                      {day && (
                        <Button
                          variant="ghost"
                          className={cn(
                            "size-7 p-0 text-xs font-normal",
                            DAY_STYLE[day.kind]
                          )}
                          aria-label={`${row.name}, ${formatDayMonth(date)}: ${DAY_KINDS[day.kind]}`}
                          onClick={() => onOpen(row, day)}
                        >
                          {DAY_MARK[day.kind]}
                        </Button>
                      )}
                    </TableCell>
                  )
                })}
                {[row.totals.present, row.totals.leave, row.totals.absent].map(
                  (total, index) => (
                    <TableCell
                      key={index}
                      className="border-t px-3 text-right tabular-nums"
                    >
                      {total / 2}
                    </TableCell>
                  )
                )}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

/** A month does not fit on a phone, so there the days are on the page of each person. */
function CompactSheet({ rows }: { rows: SheetRow[] }) {
  const { basePath } = useWorkspace()
  return (
    <DividedList className="md:hidden">
      {rows.map(({ id, name, totals }) => (
        <Item key={id} asChild className="flex-nowrap px-1 py-3">
          <Link href={`${basePath}/people/employees/${id}?show=attendance`}>
            <ItemContent className="min-w-0">
              <ItemTitle>{name}</ItemTitle>
              <ItemDescription>
                {formatDays(totals.present)} present, {totals.leave / 2} leave,{" "}
                {totals.absent / 2} absent
              </ItemDescription>
            </ItemContent>
            {totals.missing > 0 && (
              <Badge variant="secondary" className="bg-due/12 text-due">
                {totals.missing} open
              </Badge>
            )}
          </Link>
        </Item>
      ))}
    </DividedList>
  )
}
