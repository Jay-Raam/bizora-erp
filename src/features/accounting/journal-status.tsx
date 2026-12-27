import { Badge } from "@/components/ui/badge"
import type { JournalStatus } from "@/graphql/generated/graphql"

const STATUS: Record<JournalStatus, { label: string; className?: string }> = {
  draft: { label: "Draft", className: "text-muted-foreground" },
  approval: { label: "In approval" },
  posted: { label: "Posted", className: "bg-primary/10 text-primary" },
  discarded: { label: "Discarded", className: "text-muted-foreground line-through" },
}

export const journalStatusText = (status: JournalStatus) => STATUS[status].label

export function JournalStatusBadge({ status }: { status: JournalStatus }) {
  return (
    <Badge variant="secondary" className={STATUS[status].className}>
      {STATUS[status].label}
    </Badge>
  )
}
