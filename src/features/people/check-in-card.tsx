"use client"

import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Spinner } from "@/components/ui/spinner"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  CheckInDocument,
  MyRecordDocument,
  MyTodayDocument,
  type MyTodayQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate } from "@/shared/dates"
import { clockOf, formatClock } from "@/shared/people/clock"

/** For Home. Shows nothing to people who are not in the list of employees. */
export function CheckInOnHome() {
  const { settings, basePath } = useWorkspace()
  const { data } = useApi(MyRecordDocument, { at: settings.at })
  const status = data?.myRecord?.status
  if (!status || status === "left" || status === "upcoming") return null
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-lg font-semibold tracking-tight">My day</h2>
        <Button variant="ghost" size="sm" asChild>
          <Link href={`${basePath}/people/me`}>Open my work</Link>
        </Button>
      </div>
      <CheckInCard />
    </section>
  )
}

/** One large button in reach of the thumb: coming in the morning, going in the evening. */
export function CheckInCard() {
  const { at } = useWorkspace().settings
  const query = useApi(MyTodayDocument, { at })
  const checkIn = useChange(CheckInDocument, "Noted")
  if (query.isPending) return <Skeleton className="h-36" />
  if (query.isError) return null
  const today = query.data.myToday
  const { headline, button } = describe(today)
  const isDone = Boolean(today.day?.leftAt)
  return (
    <Card>
      <CardContent className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm text-muted-foreground">
            {formatDate(today.date)}, {dayText(today)}
          </p>
          <p className="mt-1 text-2xl font-semibold tracking-tight text-balance">
            {headline}
          </p>
        </div>
        <Button
          variant={isDone ? "outline" : "default"}
          className="h-14 w-full text-base sm:w-44"
          disabled={checkIn.isPending}
          onClick={() => checkIn.mutate({ at })}
        >
          {checkIn.isPending && <Spinner />}
          {button}
        </Button>
      </CardContent>
    </Card>
  )
}

type Today = MyTodayQuery["myToday"]

function describe({ day }: Today): { headline: string; button: string } {
  if (!day?.cameAt) return { headline: "You have not checked in", button: "Check in" }
  const came = formatClock(clockOf(day.cameAt))
  if (!day.leftAt)
    return { headline: `You have been here since ${came}`, button: "Check out" }
  return {
    headline: `${came} to ${formatClock(clockOf(day.leftAt))}`,
    button: "Check out later",
  }
}

function dayText({ holiday, isFree, startsAt, endsAt, day }: Today): string {
  if (holiday) return `holiday: ${holiday}`
  if (day?.kind === "leave") return "you are on leave"
  if (isFree) return "your day off"
  return `${formatClock(startsAt)} to ${formatClock(endsAt)}`
}
