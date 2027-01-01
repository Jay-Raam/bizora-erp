import { useState } from "react"
import Link from "next/link"
import { CalendarPlusIcon } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { useNow } from "@/lib/use-now"
import { formatDayMonth, todayInIndia } from "@/shared/dates"
import { dayOf, formatClock } from "@/shared/moments"
import type { Entry, Home } from "../chat-device"
import { endOf } from "./calendar"
import { MeetingDialog } from "./meeting-form"

type Row = Home["meetings"][number] & { entry: Entry }

/** What comes next on top, and below it what was. */
export function MeetingsList({ home, chosen }: { home: Home; chosen: string | null }) {
  const [planning, setPlanning] = useState(false)
  const now = useNow()
  const rows = home.meetings.flatMap((meeting): Row[] => {
    const entry = home.chats.find((chat) => chat.id === meeting.chatId)
    return entry ? [{ ...meeting, entry }] : []
  })
  const isOver = (row: Row) => row.isCancelled || Date.parse(endOf(row)) < now
  const next = rows.filter((row) => !isOver(row))
  const earlier = rows.filter(isOver).toReversed().slice(0, 20)
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      <Button className="w-full" onClick={() => setPlanning(true)}>
        <CalendarPlusIcon /> New meeting
      </Button>
      {next.length === 0 && (
        <p className="px-2 py-6 text-center text-sm text-muted-foreground">
          No meeting is planned.
        </p>
      )}
      <ul className="mt-2">
        {next.map((row) => (
          <MeetingRow
            key={row.chatId}
            row={row}
            now={now}
            isChosen={row.chatId === chosen}
          />
        ))}
      </ul>
      {earlier.length > 0 && (
        <>
          <h2 className="px-2 pt-4 pb-1 text-xs font-medium text-muted-foreground">
            Earlier
          </h2>
          <ul>
            {earlier.map((row) => (
              <MeetingRow
                key={row.chatId}
                row={row}
                now={now}
                isChosen={row.chatId === chosen}
              />
            ))}
          </ul>
        </>
      )}
      <MeetingDialog
        people={home.people}
        open={planning}
        onClose={() => setPlanning(false)}
      />
    </div>
  )
}

function MeetingRow({
  row,
  now,
  isChosen,
}: {
  row: Row
  now: number
  isChosen: boolean
}) {
  const { basePath } = useWorkspace()
  const { startsAt, isCancelled, entry, chatId } = row
  const day = dayOf(startsAt)
  const isNow =
    !isCancelled && Date.parse(startsAt) <= now && now < Date.parse(endOf(row))
  return (
    <li>
      <Link
        href={`${basePath}/chat?group=${chatId}`}
        aria-current={isChosen ? "page" : undefined}
        className={cn(
          "flex items-center gap-3 rounded-lg px-2 py-2.5 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
          isChosen && "bg-muted"
        )}
      >
        <span className="w-16 shrink-0 tabular-nums">
          <span className="block font-medium">{formatClock(startsAt)}</span>
          <span className="block text-xs text-muted-foreground">
            {day === todayInIndia() ? "Today" : formatDayMonth(day)}
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={cn("block truncate font-medium", isCancelled && "line-through")}
          >
            {entry.name}
          </span>
          <span className={cn("block text-muted-foreground", isNow && "text-primary")}>
            {isCancelled ? "Cancelled" : isNow ? "Now" : `${row.minutes} minutes`}
          </span>
        </span>
        {entry.unread > 0 && (
          <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground">
            {entry.unread}
            <span className="sr-only"> unread</span>
          </span>
        )}
      </Link>
    </li>
  )
}
