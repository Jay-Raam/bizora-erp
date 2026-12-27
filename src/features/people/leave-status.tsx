import { Badge } from "@/components/ui/badge"
import type { LeaveStatus } from "@/graphql/generated/graphql"
import { formatDate, formatDayMonth, type IsoDate } from "@/shared/dates"

const STATUS: Record<LeaveStatus, { label: string; className?: string }> = {
  approval: { label: "Waiting" },
  approved: { label: "Approved", className: "bg-primary/10 text-primary" },
  stopped: { label: "Not approved", className: "text-muted-foreground" },
  cancelled: { label: "Cancelled", className: "text-muted-foreground line-through" },
}

export const leaveStatusText = (status: LeaveStatus) => STATUS[status].label

export function LeaveStatusBadge({ status }: { status: LeaveStatus }) {
  return (
    <Badge variant="secondary" className={STATUS[status].className}>
      {STATUS[status].label}
    </Badge>
  )
}

/** "28 Dec to 2 Jan 2027". */
export const formatRange = (from: IsoDate, to: IsoDate) =>
  from === to ? formatDate(from) : `${formatDayMonth(from)} to ${formatDate(to)}`
