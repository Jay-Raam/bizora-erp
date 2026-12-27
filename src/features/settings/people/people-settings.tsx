"use client"

import { useState } from "react"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DividedList } from "@/components/common/divided-list"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  CloseLeaveTypeDocument,
  PeopleSetupDocument,
  RemoveHolidayDocument,
  type PeopleSetupQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate, todayInIndia } from "@/shared/dates"
import { formatClock } from "@/shared/people/clock"
import { formatDays } from "@/shared/people/half-days"
import { DepartmentDialog } from "./department-dialog"
import { HolidayDialog } from "./holiday-dialog"
import { LeaveTypeDialog } from "./leave-type-dialog"
import { ShiftDialog } from "./shift-dialog"
import { WEEKDAYS } from "./weekdays"

type Setup = PeopleSetupQuery["peopleSetup"]
export type Shift = Setup["shifts"][number]
export type LeaveType = Setup["leaveTypes"][number]
export type Department = Setup["departments"][number]

type Open =
  | { what: "shift"; record: Shift | null }
  | { what: "leaveType"; record: LeaveType | null }
  | { what: "department"; record: Department | null }
  | { what: "holiday" }
  | null

export function PeopleSettings() {
  const { settings, canEverywhere } = useWorkspace()
  const allowed = canEverywhere("workingTime.edit")
  const query = useApi(PeopleSetupDocument, { at: settings.at }, { enabled: allowed })
  const [open, setOpen] = useState<Open>(null)
  if (!allowed) return <NoAccess what="working time and leave" />
  if (query.isPending) return <Skeleton className="h-96 max-w-3xl" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const setup = query.data.peopleSetup
  const close = () => setOpen(null)

  return (
    <div className="flex max-w-3xl flex-col gap-10">
      <PageHeader
        title="Working time and leave"
        description="Changes count for every month that is not closed yet"
      />
      <Shifts
        shifts={setup.shifts}
        onOpen={(record) => setOpen({ what: "shift", record })}
      />
      <LeaveTypes
        leaveTypes={setup.leaveTypes}
        onOpen={(record) => setOpen({ what: "leaveType", record })}
      />
      <Holidays holidays={setup.holidays} onAdd={() => setOpen({ what: "holiday" })} />
      <Departments
        departments={setup.departments}
        onOpen={(record) => setOpen({ what: "department", record })}
      />
      {open?.what === "shift" && <ShiftDialog shift={open.record} onClose={close} />}
      {open?.what === "leaveType" && (
        <LeaveTypeDialog leaveType={open.record} onClose={close} />
      )}
      {open?.what === "department" && (
        <DepartmentDialog department={open.record} onClose={close} />
      )}
      {open?.what === "holiday" && <HolidayDialog onClose={close} />}
    </div>
  )
}

function Section({
  title,
  hint,
  addLabel,
  onAdd,
  children,
}: {
  title: string
  hint: string
  addLabel: string
  onAdd: () => void
  children: React.ReactNode
}) {
  return (
    <section>
      <div className="mb-3 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          <p className="text-sm text-muted-foreground">{hint}</p>
        </div>
        <Button variant="outline" size="sm" onClick={onAdd}>
          {addLabel}
        </Button>
      </div>
      {children}
    </section>
  )
}

function Shifts({
  shifts,
  onOpen,
}: {
  shifts: Shift[]
  onOpen: (shift: Shift | null) => void
}) {
  const daysOff = (shift: Shift) =>
    shift.offDays.length === 0
      ? "no days off"
      : `${shift.offDays.map((day) => WEEKDAYS[day]).join(" and ")} off`
  return (
    <Section
      title="Working times"
      hint="Everyone has the usual one, unless you give them another on their page."
      addLabel="Add working time"
      onAdd={() => onOpen(null)}
    >
      <DividedList>
        {shifts.map((shift) => (
          <Item key={shift.id} className="px-1 py-3">
            <ItemContent className="min-w-0">
              <ItemTitle>
                {shift.name} {shift.isDefault && <Badge variant="secondary">Usual</Badge>}
              </ItemTitle>
              <ItemDescription>
                {formatClock(shift.startsAt)} to {formatClock(shift.endsAt)},{" "}
                {daysOff(shift)}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button variant="ghost" size="sm" onClick={() => onOpen(shift)}>
                Edit
              </Button>
            </ItemActions>
          </Item>
        ))}
      </DividedList>
    </Section>
  )
}

function LeaveTypes({
  leaveTypes,
  onOpen,
}: {
  leaveTypes: LeaveType[]
  onOpen: (leaveType: LeaveType | null) => void
}) {
  const { at } = useWorkspace().settings
  const close = useChange(CloseLeaveTypeDocument, "No longer offered")
  const describe = (type: LeaveType) =>
    !type.paid
      ? "Unpaid, without a limit"
      : [
          `${formatDays(type.perYear)} a year`,
          type.given === "yearly" ? "given in January" : "given month by month",
          type.carryMax > 0
            ? `up to ${formatDays(type.carryMax)} go along into the next year`
            : "what is left ends in December",
        ].join(", ")
  return (
    <Section
      title="Kinds of leave"
      hint="Check these numbers with the labour law of your state."
      addLabel="Add kind of leave"
      onAdd={() => onOpen(null)}
    >
      <DividedList>
        {leaveTypes.map((type) => (
          <Item key={type.id} className="px-1 py-3">
            <ItemContent className="min-w-0">
              <ItemTitle>{type.name}</ItemTitle>
              <ItemDescription>{describe(type)}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <ConfirmButton
                label="Remove"
                title={`Stop offering ${type.name}?`}
                description="Leave that was taken stays. Nobody can ask for it any more."
                confirmLabel="Remove"
                disabled={close.isPending}
                onConfirm={() => close.mutate({ at, id: type.id })}
              />
              <Button variant="ghost" size="sm" onClick={() => onOpen(type)}>
                Edit
              </Button>
            </ItemActions>
          </Item>
        ))}
      </DividedList>
    </Section>
  )
}

function Holidays({
  holidays,
  onAdd,
}: {
  holidays: Setup["holidays"]
  onAdd: () => void
}) {
  const { settings, branches } = useWorkspace()
  const remove = useChange(RemoveHolidayDocument, "Holiday removed")
  const today = todayInIndia()
  return (
    <Section
      title="Holidays"
      hint="Festivals move every year, so add them when the dates are known."
      addLabel="Add holiday"
      onAdd={onAdd}
    >
      <DividedList>
        {holidays.map((holiday) => (
          <Item key={holiday.id} className="px-1 py-3">
            <ItemContent className="min-w-0">
              <ItemTitle className={holiday.date < today ? "text-muted-foreground" : ""}>
                {holiday.name}
              </ItemTitle>
              <ItemDescription>
                {formatDate(holiday.date)}
                {holiday.branchId &&
                  `, only ${branches.find((branch) => branch.id === holiday.branchId)?.name ?? "one branch"}`}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <ConfirmButton
                label="Remove"
                title={`Remove ${holiday.name}?`}
                description={`${formatDate(holiday.date)} becomes a normal day again.`}
                confirmLabel="Remove holiday"
                disabled={remove.isPending}
                onConfirm={() => remove.mutate({ at: settings.at, id: holiday.id })}
              />
            </ItemActions>
          </Item>
        ))}
      </DividedList>
    </Section>
  )
}

function Departments({
  departments,
  onOpen,
}: {
  departments: Department[]
  onOpen: (department: Department | null) => void
}) {
  return (
    <Section
      title="Departments"
      hint="For lists and reports."
      addLabel="Add department"
      onAdd={() => onOpen(null)}
    >
      {departments.length === 0 ? (
        <p className="text-sm text-muted-foreground">None yet.</p>
      ) : (
        <DividedList>
          {departments.map((department) => (
            <Item key={department.id} className="px-1 py-3">
              <ItemContent>
                <ItemTitle>{department.name}</ItemTitle>
              </ItemContent>
              <ItemActions>
                <Button variant="ghost" size="sm" onClick={() => onOpen(department)}>
                  Rename
                </Button>
              </ItemActions>
            </Item>
          ))}
        </DividedList>
      )}
    </Section>
  )
}
