"use client"

import { useState } from "react"
import { UserRoundXIcon } from "lucide-react"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DividedList } from "@/components/common/divided-list"
import { Facts } from "@/components/common/facts"
import { LoadError } from "@/components/common/load-error"
import { PageHeader } from "@/components/common/page-header"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { MyPayslips } from "@/features/payroll/payslip-list"
import { RecordApproval } from "@/features/approvals/record-approval"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  CancelLeaveDocument,
  MyAttendanceDocument,
  MyLeaveDocument,
  MyRecordDocument,
  MyTodayDocument,
  PeopleSetupDocument,
  WithdrawCorrectionDocument,
  WithdrawLeaveDocument,
  type MyLeaveQuery,
  type MyRecordQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate, todayInIndia } from "@/shared/dates"
import { clockOf, formatClock } from "@/shared/people/clock"
import { formatDays } from "@/shared/people/half-days"
import { CheckInCard } from "./check-in-card"
import { MyFiles } from "./employee-files"
import { MyExpenses } from "@/features/expenses/my-expenses"
import { LeaveBalances } from "./leave-balances"
import { LeaveDialog } from "./leave-dialog"
import { formatRange, LeaveStatusBadge } from "./leave-status"
import { MonthPanel } from "./month-panel"

type Me = NonNullable<MyRecordQuery["myRecord"]>
type MyLeaveRow = MyLeaveQuery["myLeave"]["rows"][number]

/** What every employee does for themselves, on one page that works with one hand on a phone. */
export function MyWork() {
  const { at } = useWorkspace().settings
  const query = useApi(MyRecordDocument, { at })
  if (query.isPending) return <Skeleton className="h-96 max-w-5xl" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const me = query.data.myRecord
  if (!me) return <NotAnEmployee />
  return (
    <div className="flex max-w-5xl flex-col gap-8">
      <PageHeader title="My work" />
      {me.status !== "left" && me.status !== "upcoming" && <CheckInCard />}
      <div className="grid gap-10 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-10">
          <MyLeave />
          <MyPayslips />
          <MyExpenses />
          <MyFiles />
          <NextHolidays />
        </div>
        <div className="flex min-w-0 flex-col gap-10">
          <MyMonth />
          <MyDetails me={me} />
        </div>
      </div>
    </div>
  )
}

function NotAnEmployee() {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <UserRoundXIcon />
        </EmptyMedia>
        <EmptyTitle>
          <h1>You are not in the list of employees</h1>
        </EmptyTitle>
        <EmptyDescription>
          Ask HR to add you with the email address you sign in with. Then you can check in
          and ask for leave here.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

function MyLeave() {
  const { at } = useWorkspace().settings
  const [asking, setAsking] = useState(false)
  const query = useApi(MyLeaveDocument, { at, after: null })
  if (query.isPending) return <Skeleton className="h-60" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const { myLeave, myLeaveBalances } = query.data
  return (
    <section>
      <div className="mb-4 flex items-center justify-between gap-4">
        <h2 className="text-lg font-semibold tracking-tight">My leave</h2>
        <Button onClick={() => setAsking(true)}>Ask for leave</Button>
      </div>
      <LeaveBalances balances={myLeaveBalances} />
      {myLeave.rows.length > 0 && (
        <DividedList className="mt-6">
          {myLeave.rows.map((leave) => (
            <LeaveRow key={leave.id} leave={leave} />
          ))}
        </DividedList>
      )}
      {asking && (
        <LeaveDialog balances={myLeaveBalances} onClose={() => setAsking(false)} />
      )}
    </section>
  )
}

function LeaveRow({ leave }: { leave: MyLeaveRow }) {
  const { at } = useWorkspace().settings
  const withdraw = useChange(WithdrawLeaveDocument, "Request taken back")
  const cancel = useChange(CancelLeaveDocument, "Leave cancelled")
  const isWaiting = leave.status === "approval"
  const canCancel = leave.status === "approved" && leave.from > todayInIndia()
  return (
    <Item className="px-1 py-3">
      <ItemContent className="min-w-0">
        <ItemTitle>
          {leave.type} <LeaveStatusBadge status={leave.status} />
        </ItemTitle>
        <ItemDescription>
          {formatRange(leave.from, leave.to)}, {formatDays(leave.halfDays)}
        </ItemDescription>
        {isWaiting && <RecordApproval kind="leave" id={leave.id} />}
      </ItemContent>
      {(isWaiting || canCancel) && (
        <ItemActions>
          <ConfirmButton
            label={isWaiting ? "Take back" : "Cancel"}
            title={isWaiting ? "Take this request back?" : "Cancel this leave?"}
            description="The days go back to your balance."
            confirmLabel={isWaiting ? "Take back" : "Cancel leave"}
            disabled={withdraw.isPending || cancel.isPending}
            onConfirm={() => (isWaiting ? withdraw : cancel).mutate({ at, id: leave.id })}
          />
        </ItemActions>
      )}
    </Item>
  )
}

function MyMonth() {
  const { at } = useWorkspace().settings
  const [month, setMonth] = useState(todayInIndia().slice(0, 7))
  const query = useApi(MyAttendanceDocument, { at, month })
  return (
    <section>
      <h2 className="mb-4 text-lg font-semibold tracking-tight">My attendance</h2>
      <MonthPanel
        month={month}
        onMonth={setMonth}
        isPending={query.isPending}
        error={query.error}
        data={query.data?.myAttendance}
        onRetry={() => query.refetch()}
      />
      <WaitingCorrections />
    </section>
  )
}

function WaitingCorrections() {
  const { at } = useWorkspace().settings
  const { data } = useApi(MyTodayDocument, { at })
  const withdraw = useChange(WithdrawCorrectionDocument, "Request taken back")
  if (!data || data.myCorrections.length === 0) return null
  return (
    <DividedList className="mt-5">
      {data.myCorrections.map((correction) => (
        <Item key={correction.id} className="px-1 py-3">
          <ItemContent className="min-w-0">
            <ItemTitle>Correction for {formatDate(correction.date)} is waiting</ItemTitle>
            <ItemDescription>
              {correction.cameAt && correction.leftAt
                ? `${formatClock(clockOf(correction.cameAt))} to ${formatClock(clockOf(correction.leftAt))}`
                : "Not there"}
              . {correction.reason}
            </ItemDescription>
            <RecordApproval kind="attendance" id={correction.id} />
          </ItemContent>
          <ItemActions>
            <Button
              variant="ghost"
              size="sm"
              disabled={withdraw.isPending}
              onClick={() => withdraw.mutate({ at, id: correction.id })}
            >
              Take back
            </Button>
          </ItemActions>
        </Item>
      ))}
    </DividedList>
  )
}

function NextHolidays() {
  const { settings, branches } = useWorkspace()
  const { data } = useApi(PeopleSetupDocument, { at: settings.at })
  const today = todayInIndia()
  const holidays = (data?.peopleSetup.holidays ?? []).filter(
    (holiday) =>
      holiday.date >= today &&
      (!holiday.branchId || branches.some((branch) => branch.id === holiday.branchId))
  )
  if (holidays.length === 0) return null
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold tracking-tight">Next holidays</h2>
      <Facts
        facts={holidays
          .slice(0, 6)
          .map((holiday) => ({ label: formatDate(holiday.date), value: holiday.name }))}
      />
    </section>
  )
}

function MyDetails({ me }: { me: Me }) {
  const [now] = me.postings
  const orNothing = (text: string | null | undefined) => text || "Not entered"
  return (
    <section>
      <h2 className="mb-1 text-lg font-semibold tracking-tight">What HR has about me</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Tell HR when something here is not right.
      </p>
      <Facts
        className="sm:grid-cols-2"
        facts={[
          { label: "Name", value: me.name },
          { label: "Employee code", value: me.code },
          { label: "Job", value: `${now.jobTitle}, ${now.branch}` },
          { label: "Reports to", value: me.manager ?? null },
          { label: "First day", value: formatDate(me.joinedOn) },
          { label: "Working time", value: me.shift },
          { label: "Phone", value: orNothing(me.phone) },
          { label: "Home address", value: orNothing(me.private?.address) },
          {
            label: "Date of birth",
            value: me.private?.birthDate
              ? formatDate(me.private.birthDate)
              : "Not entered",
          },
          {
            label: "Emergency contact",
            value: orNothing(
              [me.private?.emergencyName, me.private?.emergencyPhone]
                .filter(Boolean)
                .join(", ")
            ),
          },
        ]}
      />
    </section>
  )
}
