import { Badge } from "@/components/ui/badge"
import type { ExpenseStatus } from "@/shared/trade/expense.schema"

const STATUS: Record<ExpenseStatus, { label: string; className?: string }> = {
  approval: { label: "In approval" },
  approved: { label: "To pay", className: "bg-due/10 text-due" },
  paid: { label: "Paid", className: "bg-primary/10 text-primary" },
  stopped: { label: "Not approved", className: "text-muted-foreground" },
  cancelled: { label: "Cancelled", className: "text-muted-foreground line-through" },
}

export function ExpenseStatusBadge({ status }: { status: ExpenseStatus }) {
  return (
    <Badge variant="secondary" className={STATUS[status].className}>
      {STATUS[status].label}
    </Badge>
  )
}
