"use client"

import { useState } from "react"
import { UploadIcon } from "lucide-react"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { MonthField } from "@/components/common/month-field"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { AttendanceSheetDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { todayInIndia } from "@/shared/dates"
import { AttendanceSheet, type SheetRow } from "./attendance-sheet"
import { CloseMonthDialog, ReopenMonthDialog } from "./close-month"
import { DayDialog } from "./day-dialog"
import { ImportDialog } from "./import-dialog"
import type { Day } from "./month-calendar"

type Open = "import" | "close" | "reopen" | { person: SheetRow; day: Day } | null

export function AttendanceScreen() {
  const { at, can, canEverywhere } = useWorkspace()
  const thisMonth = todayInIndia().slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  const [open, setOpen] = useState<Open>(null)
  const list = useRemoteList<"name">({ id: "name", desc: false })
  const { after, search } = list.variables
  const allowed = can("attendance.view")
  const query = useApi(
    AttendanceSheetDocument,
    { at, month, after, search },
    { enabled: allowed, keepPrevious: true }
  )
  if (!allowed) return <NoAccess what="attendance" />
  const sheet = query.data?.attendanceSheet
  const close = () => setOpen(null)

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Attendance"
        description="Choose a day to see its times or to correct it"
      >
        {can("attendance.add") && (
          <Button variant="outline" onClick={() => setOpen("import")}>
            <UploadIcon /> Load file
          </Button>
        )}
        {sheet &&
          month < thisMonth &&
          canEverywhere(sheet.closed ? "attendanceMonth.edit" : "attendanceMonth.add") &&
          (sheet.closed ? (
            <Button variant="outline" onClick={() => setOpen("reopen")}>
              Open month again
            </Button>
          ) : (
            <Button onClick={() => setOpen("close")}>Close month</Button>
          ))}
      </PageHeader>
      <div className="flex flex-wrap items-end gap-4">
        <MonthField
          month={month}
          onChange={(next) => {
            setMonth(next)
            list.goToStart()
          }}
        />
        <Field className="w-full sm:w-64">
          <FieldLabel htmlFor="person">Employee</FieldLabel>
          <Input
            id="person"
            type="search"
            placeholder="Name or code"
            value={list.search}
            onChange={(event) => list.setSearch(event.target.value)}
          />
        </Field>
        {sheet?.closed && (
          <Badge variant="secondary" className="mb-2">
            This month is closed
          </Badge>
        )}
      </div>
      {query.isPending && <Skeleton className="h-96" />}
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      {sheet && sheet.rows.length === 0 && (
        <ListEmpty
          title="Nobody worked here in this month"
          hint="Choose another month or branch."
        />
      )}
      {sheet && sheet.rows.length > 0 && (
        <AttendanceSheet
          month={month}
          rows={sheet.rows}
          onOpen={(person, day) => setOpen({ person, day })}
        />
      )}
      {sheet && (list.pageIndex > 0 || sheet.nextCursor) && (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>{sheet.total} people</span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={list.pageIndex === 0}
              onClick={list.goBack}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!sheet.nextCursor || query.isPlaceholderData}
              onClick={() => sheet.nextCursor && list.goNext(sheet.nextCursor)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
      {open === "import" && <ImportDialog onClose={close} />}
      {open === "close" && <CloseMonthDialog month={month} onClose={close} />}
      {open === "reopen" && <ReopenMonthDialog month={month} onClose={close} />}
      {open !== null && typeof open === "object" && (
        <DayDialog
          day={open.day}
          name={open.person.name}
          employeeId={open.person.id}
          mayCorrect={!sheet?.closed}
          onClose={close}
        />
      )}
    </div>
  )
}
