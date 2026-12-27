import { Badge } from "@/components/ui/badge"
import type { PayRunStatus } from "@/graphql/generated/graphql"

const STATUS: Record<PayRunStatus, { label: string; className?: string }> = {
  draft: { label: "Draft" },
  approval: { label: "In approval", className: "bg-due/12 text-due" },
  finished: { label: "Finished", className: "bg-primary/10 text-primary" },
  discarded: { label: "Discarded", className: "text-muted-foreground" },
}

export function RunStatusBadge({ status }: { status: PayRunStatus }) {
  return (
    <Badge variant="secondary" className={STATUS[status].className}>
      {STATUS[status].label}
    </Badge>
  )
}
