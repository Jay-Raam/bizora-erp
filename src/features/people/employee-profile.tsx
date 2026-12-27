"use client"

import { useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { ChevronDownIcon } from "lucide-react"
import { BackLink } from "@/components/common/back-link"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DividedList } from "@/components/common/divided-list"
import { Facts } from "@/components/common/facts"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Field, FieldLabel } from "@/components/ui/field"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { RecordHistory } from "@/features/history/record-history"
import { PersonPay } from "@/features/payroll/person-pay"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ConfirmEmployeeDocument,
  EmployeeAttendanceDocument,
  EmployeeDocument,
  LeaveBalancesDocument,
  SetEmployeeTaskDoneDocument,
  SetLeavingDocument,
  type EmployeeQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate, todayInIndia } from "@/shared/dates"
import { AssignShiftDialog } from "./assign-shift-dialog"
import { EmployeeFiles } from "./employee-files"
import { ExtraDetails } from "./extra-details"
import { EmployeeStatusBadge, initialsOf } from "./employee-status"
import { LeaveBalances } from "./leave-balances"
import { LeaveDialog } from "./leave-dialog"
import { LeavingDialog } from "./leaving-dialog"
import { MonthPanel } from "./month-panel"
import { PersonSheet } from "./person-sheet"

type Employee = EmployeeQuery["employee"]

export function EmployeeProfile({ id }: { id: string }) {
  const { settings, basePath } = useWorkspace()
  const allowed = settings.can("employee.view")
  const query = useApi(EmployeeDocument, { at: settings.at, id }, { enabled: allowed })
  if (!allowed) return <NoAccess what="employees" />
  if (query.isPending) return <Skeleton className="h-96" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const { employee } = query.data
  const [now] = employee.postings

  return (
    <div>
      <BackLink href={`${basePath}/people/employees`}>Employees</BackLink>
      <header className="mb-6 flex flex-wrap items-center gap-4">
        <Avatar className="size-14">
          <AvatarFallback className="text-lg">{initialsOf(employee.name)}</AvatarFallback>
        </Avatar>
        <div className="mr-auto min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-2xl font-semibold tracking-tight">{employee.name}</h1>
            <EmployeeStatusBadge status={employee.status} />
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {now.jobTitle}, {now.branch}, {employee.code}
          </p>
        </div>
        <Actions employee={employee} />
      </header>
      <Sections employee={employee} />
    </div>
  )
}

/** Which rights the person has in the branch of this employee. */
function useRights({ branchId }: Employee) {
  const { settings, branches } = useWorkspace()
  const slug = branches.find((branch) => branch.id === branchId)?.slug ?? ""
  return {
    edit: settings.can("employee.edit", slug),
    leaving: settings.can("employee.delete", slug),
    attendance: settings.can("attendance.edit", slug),
    pay: settings.can("salary.view", slug),
    files: settings.can("employeeFile.view", slug),
    changePay: settings.can("salary.edit", slug),
  }
}

function Actions({ employee }: { employee: Employee }) {
  const { settings, basePath } = useWorkspace()
  const { at } = settings
  const rights = useRights(employee)
  const [open, setOpen] = useState<"person" | "shift" | "leaving" | null>(null)
  const confirm = useChange(ConfirmEmployeeDocument, "Probation finished")
  const stay = useChange(SetLeavingDocument, "The last day was removed")
  const close = () => setOpen(null)
  const { id, status } = employee
  if (!rights.edit && !rights.leaving && !rights.attendance) return null

  return (
    <div className="flex flex-wrap items-center gap-2">
      {rights.edit && status === "probation" && (
        <ConfirmButton
          variant="default"
          size="default"
          label="Finish probation"
          title={`Finish the probation of ${employee.name}?`}
          description="From today they are a confirmed employee."
          confirmLabel="Finish probation"
          disabled={confirm.isPending}
          onConfirm={() => confirm.mutate({ at, id, on: todayInIndia() })}
        />
      )}
      {rights.leaving && status === "notice" && (
        <ConfirmButton
          variant="outline"
          size="default"
          label="They stay"
          title={`${employee.name} stays after all?`}
          description="The last day and the open tasks for leaving are removed."
          confirmLabel="Remove last day"
          disabled={stay.isPending}
          onConfirm={() => stay.mutate({ at, id, values: null })}
        />
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline">
            Change <ChevronDownIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          {rights.edit && (
            <>
              <DropdownMenuItem onSelect={() => setOpen("person")}>
                Personal details
              </DropdownMenuItem>
              {status !== "left" && (
                <DropdownMenuItem asChild>
                  <Link href={`${basePath}/people/employees/${id}/move`}>
                    Branch, job or manager
                  </Link>
                </DropdownMenuItem>
              )}
            </>
          )}
          {rights.attendance && (
            <DropdownMenuItem onSelect={() => setOpen("shift")}>
              Working time
            </DropdownMenuItem>
          )}
          {rights.leaving && (
            <DropdownMenuItem onSelect={() => setOpen("leaving")}>
              Last day
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {open === "person" && <PersonSheet employee={employee} onClose={close} />}
      {open === "shift" && <AssignShiftDialog employee={employee} onClose={close} />}
      {open === "leaving" && <LeavingDialog employee={employee} onClose={close} />}
    </div>
  )
}

function Sections({ employee }: { employee: Employee }) {
  const rights = useRights(employee)
  const wanted = useSearchParams().get("show")
  if (!rights.attendance && !rights.pay && !rights.files)
    return <Overview employee={employee} />
  const mayShow =
    wanted === "pay"
      ? rights.pay
      : wanted === "files"
        ? rights.files
        : wanted !== null && rights.attendance
  return (
    <Tabs defaultValue={mayShow ? wanted! : "overview"} className="gap-6">
      <TabsList>
        <TabsTrigger value="overview">Overview</TabsTrigger>
        {rights.attendance && (
          <>
            <TabsTrigger value="attendance">Attendance</TabsTrigger>
            <TabsTrigger value="leave">Leave</TabsTrigger>
          </>
        )}
        {rights.pay && <TabsTrigger value="pay">Pay</TabsTrigger>}
        {rights.files && <TabsTrigger value="files">Files</TabsTrigger>}
      </TabsList>
      <TabsContent value="overview">
        <Overview employee={employee} />
      </TabsContent>
      {rights.attendance && (
        <>
          <TabsContent value="attendance" className="max-w-xl">
            <Attendance employee={employee} />
          </TabsContent>
          <TabsContent value="leave" className="max-w-3xl">
            <Leave employee={employee} />
          </TabsContent>
        </>
      )}
      {rights.files && (
        <TabsContent value="files" className="max-w-3xl">
          <EmployeeFiles employee={employee} />
        </TabsContent>
      )}
      {rights.pay && (
        <TabsContent value="pay">
          <PersonPay employee={employee} mayChange={rights.changePay} />
        </TabsContent>
      )}
    </Tabs>
  )
}

const dateOrNothing = (date: string | null | undefined) =>
  date ? formatDate(date) : null

function Overview({ employee }: { employee: Employee }) {
  const rights = useRights(employee)
  const [now] = employee.postings
  const joining = employee.tasks.filter((task) => task.kind === "joining")
  const leaving = employee.tasks.filter((task) => task.kind === "leaving")
  return (
    <div className="grid gap-10 lg:grid-cols-[3fr_2fr]">
      <div className="flex min-w-0 flex-col gap-8">
        <Facts
          facts={[
            { label: "Department", value: now.department ?? null },
            { label: "Reports to", value: employee.manager ?? null },
            { label: "Working time", value: employee.shift },
            { label: "First day", value: formatDate(employee.joinedOn) },
            {
              label: "Probation until",
              value: employee.confirmedOn ? null : dateOrNothing(employee.probationUntil),
            },
            { label: "Confirmed", value: dateOrNothing(employee.confirmedOn) },
            { label: "Notice given", value: dateOrNothing(employee.resignedOn) },
            { label: "Last day", value: dateOrNothing(employee.lastDay) },
            { label: "Email", value: employee.email },
            { label: "Phone", value: employee.phone },
            { label: "Sign-in", value: employee.hasSignIn ? "Connected" : "None" },
          ]}
        />
        {employee.private && (
          <section>
            <h2 className="mb-3 text-lg font-semibold tracking-tight">Private details</h2>
            <Facts
              facts={[
                {
                  label: "Home address",
                  value: employee.private.address || "Not entered",
                },
                {
                  label: "Date of birth",
                  value: dateOrNothing(employee.private.birthDate) ?? "Not entered",
                },
                {
                  label: "Emergency contact",
                  value:
                    [employee.private.emergencyName, employee.private.emergencyPhone]
                      .filter(Boolean)
                      .join(", ") || "Not entered",
                },
              ]}
            />
          </section>
        )}
        {employee.private && (
          <ExtraDetails
            employee={employee}
            values={employee.private.extra}
            editable={rights.edit}
          />
        )}
        {employee.postings.length > 1 && (
          <section>
            <h2 className="mb-2 text-lg font-semibold tracking-tight">Work so far</h2>
            <DividedList>
              {employee.postings.map((posting) => (
                <Item key={posting.startsOn} className="px-1 py-3">
                  <ItemContent>
                    <ItemTitle>{posting.jobTitle}</ItemTitle>
                    <ItemDescription>
                      {[posting.department, posting.branch].filter(Boolean).join(", ")},
                      from {formatDate(posting.startsOn)}
                    </ItemDescription>
                  </ItemContent>
                </Item>
              ))}
            </DividedList>
          </section>
        )}
      </div>
      <div className="flex flex-col gap-8">
        <Tasks title="Before the last day" tasks={leaving} employee={employee} />
        <Tasks title="Joining" tasks={joining} employee={employee} />
        <RecordHistory entityType="employee" entityId={employee.id} />
      </div>
    </div>
  )
}

function Tasks({
  title,
  tasks,
  employee,
}: {
  title: string
  tasks: Employee["tasks"]
  employee: Employee
}) {
  const { at } = useWorkspace().settings
  const change = useChange(SetEmployeeTaskDoneDocument, "Task updated")
  const { edit } = useRights(employee)
  if (tasks.length === 0) return null
  return (
    <section>
      <h2 className="mb-3 flex items-baseline justify-between text-lg font-semibold tracking-tight">
        {title}
        <span className="text-sm font-normal text-muted-foreground">
          {tasks.filter((task) => task.done).length} of {tasks.length} done
        </span>
      </h2>
      <div className="flex flex-col gap-3">
        {tasks.map((task) => (
          <Field key={task.id} orientation="horizontal">
            <Checkbox
              id={task.id}
              checked={task.done}
              disabled={!edit || change.isPending}
              onCheckedChange={(checked) =>
                change.mutate({ at, id: task.id, done: checked === true })
              }
            />
            <FieldLabel htmlFor={task.id} className="font-normal">
              {task.title}
            </FieldLabel>
          </Field>
        ))}
      </div>
    </section>
  )
}

function Attendance({ employee }: { employee: Employee }) {
  const { at } = useWorkspace().settings
  const [month, setMonth] = useState(todayInIndia().slice(0, 7))
  const query = useApi(EmployeeAttendanceDocument, { at, employeeId: employee.id, month })
  return (
    <MonthPanel
      month={month}
      onMonth={setMonth}
      isPending={query.isPending}
      error={query.error}
      data={query.data?.employeeAttendance}
      onRetry={() => query.refetch()}
      employee={employee}
    />
  )
}

function Leave({ employee }: { employee: Employee }) {
  const { at } = useWorkspace().settings
  const [entering, setEntering] = useState(false)
  const query = useApi(LeaveBalancesDocument, { at, employeeId: employee.id })
  if (query.isPending) return <Skeleton className="h-24" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const balances = query.data.leaveBalances
  return (
    <div className="flex flex-col items-start gap-6">
      <div className="w-full">
        <LeaveBalances balances={balances} />
      </div>
      <Button onClick={() => setEntering(true)}>Enter leave</Button>
      {entering && (
        <LeaveDialog
          balances={balances}
          employee={employee}
          onClose={() => setEntering(false)}
        />
      )}
    </div>
  )
}
