import { ClockIcon, LockIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { useNow } from "@/lib/use-now"
import { cn } from "@/lib/utils"
import type { ApprovalStatus } from "@/graphql/generated/graphql"
import { APPROVAL_KINDS } from "@/shared/approvals/approval.schema"

export const kindLabel = (kind: string) =>
  Object.hasOwn(APPROVAL_KINDS, kind)
    ? APPROVAL_KINDS[kind as keyof typeof APPROVAL_KINDS].label
    : kind

const HOUR = 60 * 60_000
const URGENT_HOURS = 4

/** "3 h left", in amber when little time is left. */
export function TimeLeft({ dueAt }: { dueAt: string | null | undefined }) {
  const now = useNow()
  if (!dueAt) return null
  const hours = (Date.parse(dueAt) - now) / HOUR
  const text =
    hours <= 0
      ? "Time is over"
      : hours < 1
        ? `${Math.max(1, Math.floor(hours * 60))} min left`
        : hours < 48
          ? `${Math.floor(hours)} h left`
          : `${Math.floor(hours / 24)} days left`
  return (
    <Badge
      variant="secondary"
      className={cn(hours <= URGENT_HOURS && "bg-due/12 text-due")}
    >
      <ClockIcon /> {text}
    </Badge>
  )
}

const STATUS: Record<ApprovalStatus, { label: string; className?: string }> = {
  waiting: { label: "Waiting" },
  approved: { label: "Approved", className: "bg-primary/10 text-primary" },
  rejected: { label: "Rejected", className: "bg-destructive/10 text-destructive" },
  withdrawn: { label: "Taken back", className: "text-muted-foreground" },
  expired: { label: "Ran out of time", className: "bg-due/12 text-due" },
}

export function ApprovalStatusBadge({
  status,
  locked,
}: {
  status: ApprovalStatus
  /** Waiting, but its time is over. */
  locked: boolean
}) {
  if (locked)
    return (
      <Badge variant="secondary" className="bg-due/12 text-due">
        <LockIcon /> Time over
      </Badge>
    )
  return (
    <Badge variant="secondary" className={STATUS[status].className}>
      {STATUS[status].label}
    </Badge>
  )
}
