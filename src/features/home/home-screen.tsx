"use client"

import { useState } from "react"
import Link from "next/link"
import {
  ArrowDownLeftIcon,
  ArrowUpRightIcon,
  CircleCheckBigIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { DividedList } from "@/components/common/divided-list"
import { LoadError } from "@/components/common/load-error"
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
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { kindLabel, TimeLeft } from "@/features/approvals/approval-text"
import { useWaitingApprovals } from "@/features/approvals/use-approvals"
import { CheckInOnHome } from "@/features/people/check-in-card"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  DueInWeekDocument,
  MoneyAheadDocument,
  type MoneyAheadQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { formatDayMonth, todayInIndia } from "@/shared/dates"
import { formatMoney, formatMoneyShort, sum } from "@/shared/money"
import { DOCUMENT_KINDS } from "@/shared/trade/document-kinds"
import { MoneyAheadChart } from "./money-ahead-chart"

type MoneyAhead = MoneyAheadQuery["moneyAhead"]
export type MoneyWeek = MoneyAhead["weeks"][number]

export function HomeScreen() {
  const { can, user } = useWorkspace()
  if (can("moneyAhead.view")) return <MoneyHome />
  // Without the right to see the books, Home is about what waits for this person.
  return (
    <div className="flex max-w-2xl flex-col gap-8">
      <h1 className="text-3xl font-semibold tracking-tight">Hello, {user.name}</h1>
      <CheckInOnHome />
      <WaitingForYou />
    </div>
  )
}

function MoneyHome() {
  const { at } = useWorkspace()
  const [selected, setSelected] = useState(0)
  const query = useApi(MoneyAheadDocument, { at })
  if (query.isPending) return <Skeleton className="h-[32rem]" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const money = query.data.moneyAhead
  const { weeks } = money

  return (
    <div className="flex flex-col gap-8">
      <section>
        <Headline money={money} />
        <MoneyAheadChart weeks={weeks} selected={selected} onSelect={setSelected} />
      </section>
      <div className="grid gap-8 xl:grid-cols-[3fr_2fr]">
        <WeekDetail week={weeks[selected]} />
        <div className="flex flex-col gap-8">
          <CheckInOnHome />
          <WaitingForYou />
          {money.lateInvoices.count > 0 && <LateNotice {...money.lateInvoices} />}
        </div>
      </div>
    </div>
  )
}

function Headline({ money: { weeks, inBank } }: { money: MoneyAhead }) {
  const moneyIn = sum(weeks.map((week) => week.moneyIn))
  const moneyOut = sum(weeks.map((week) => week.moneyOut))
  const lowest = weeks.reduce((low, week) => (week.balance < low.balance ? week : low))
  const isQuiet = moneyIn === 0 && moneyOut === 0
  return (
    <>
      <h1 className="max-w-3xl text-3xl leading-tight font-semibold tracking-tight text-balance md:text-4xl">
        {isQuiet
          ? `${formatMoneyShort(inBank)} in the bank, and nothing due by ${formatDayMonth(weeks[weeks.length - 1].end)}`
          : `${formatMoneyShort(moneyIn)} coming in, ${formatMoneyShort(moneyOut)} going out by ${formatDayMonth(weeks[weeks.length - 1].end)}`}
      </h1>
      <p className="mt-2 mb-6 text-muted-foreground">
        {isQuiet
          ? "Open invoices and bills appear here by the week they are due."
          : `Your bank balance is lowest in the week of ${formatDayMonth(lowest.start)}, at ${formatMoneyShort(lowest.balance)}, if everything is paid on its due date.`}
      </p>
    </>
  )
}

function WeekDetail({ week }: { week: MoneyWeek }) {
  const { at, basePath } = useWorkspace()
  const due = useApi(DueInWeekDocument, { at, week: week.start })
  const today = todayInIndia()
  const rows = due.data?.dueInWeek ?? []

  return (
    <section aria-live="polite">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-lg font-semibold tracking-tight">
          {formatDayMonth(week.start)} to {formatDayMonth(week.end)}
        </h2>
        <Button variant="ghost" size="sm" asChild>
          <Link href={`${basePath}/sales/invoices`}>All invoices</Link>
        </Button>
      </div>
      {due.isPending && <Skeleton className="h-40" />}
      {due.isError && <LoadError error={due.error} onRetry={() => due.refetch()} />}
      {due.data && rows.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>Nothing due this week</EmptyTitle>
            <EmptyDescription>
              Choose another week above to see what is planned.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {rows.length > 0 && (
        <DividedList>
          {rows.map((row) => {
            const kind = row.kind === "invoice" ? "invoice" : "bill"
            return (
              <Item key={row.id} asChild className="flex-nowrap px-1 py-3">
                <Link href={`${basePath}${DOCUMENT_KINDS[kind].path}/${row.id}`}>
                  <ItemMedia>
                    {kind === "invoice" ? (
                      <ArrowDownLeftIcon
                        className="size-5 text-money-in"
                        aria-label="Money in"
                      />
                    ) : (
                      <ArrowUpRightIcon
                        className="size-5 text-money-out"
                        aria-label="Money out"
                      />
                    )}
                  </ItemMedia>
                  <ItemContent className="min-w-0">
                    <ItemTitle>{row.contact}</ItemTitle>
                    <ItemDescription className="line-clamp-1">
                      {DOCUMENT_KINDS[kind].label} {row.number}
                    </ItemDescription>
                  </ItemContent>
                  <ItemContent className="items-end">
                    <ItemTitle>{formatMoney(row.open)}</ItemTitle>
                    <ItemDescription>
                      {row.dueDate < today ? "Was due" : "Due"}{" "}
                      {formatDayMonth(row.dueDate)}
                    </ItemDescription>
                  </ItemContent>
                </Link>
              </Item>
            )
          })}
        </DividedList>
      )}
    </section>
  )
}

function WaitingForYou() {
  const { basePath, branch } = useWorkspace()
  const { approvals, isPending } = useWaitingApprovals()
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-lg font-semibold tracking-tight">
          Waiting for your approval
        </h2>
        <Button variant="ghost" size="sm" asChild>
          <Link href={`${basePath}/approvals`}>Open approvals</Link>
        </Button>
      </div>
      {isPending && <Skeleton className="h-32" />}
      {!isPending && approvals.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <CircleCheckBigIcon />
            </EmptyMedia>
            <EmptyTitle>Nothing is waiting for you</EmptyTitle>
          </EmptyHeader>
        </Empty>
      )}
      {approvals.length > 0 && (
        <DividedList>
          {approvals.slice(0, 5).map((approval) => (
            <Item key={approval.id} asChild className="px-1 py-3">
              <Link href={`${basePath}/approvals?request=${approval.id}`}>
                <ItemContent className="min-w-0">
                  <ItemTitle>{approval.title}</ItemTitle>
                  <ItemDescription className="line-clamp-1">
                    {kindLabel(approval.kind)}
                    {!branch && approval.branch && `, ${approval.branch}`}
                    {approval.amount != null && `, ${formatMoney(approval.amount)}`}
                  </ItemDescription>
                </ItemContent>
                <ItemActions>
                  <TimeLeft dueAt={approval.dueAt} />
                </ItemActions>
              </Link>
            </Item>
          ))}
        </DividedList>
      )}
    </section>
  )
}

function LateNotice({ count, amount }: { count: number; amount: number }) {
  const { basePath } = useWorkspace()
  return (
    <Item className="bg-due/8">
      <ItemMedia>
        <TriangleAlertIcon className="size-5 text-due" aria-hidden />
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          {formatMoney(amount)} is overdue on {count}{" "}
          {count === 1 ? "invoice" : "invoices"}
        </ItemTitle>
        <ItemDescription>
          Not counted in the chart until the customer pays.
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button size="sm" variant="outline" asChild>
          <Link href={`${basePath}/sales/invoices?view=overdue`}>View</Link>
        </Button>
      </ItemActions>
    </Item>
  )
}
