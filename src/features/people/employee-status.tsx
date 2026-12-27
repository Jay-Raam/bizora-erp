import { Badge } from "@/components/ui/badge"
import { EMPLOYEE_STATUS, type EmployeeStatus } from "@/shared/people/status"

const STYLE: Partial<Record<EmployeeStatus, string>> = {
  active: "bg-primary/10 text-primary",
  notice: "bg-due/12 text-due",
  left: "text-muted-foreground",
}

export function EmployeeStatusBadge({ status }: { status: EmployeeStatus }) {
  return (
    <Badge variant="secondary" className={STYLE[status]}>
      {EMPLOYEE_STATUS[status]}
    </Badge>
  )
}

/** "Divya Krishnan" becomes "DK". */
export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .map((part) => part[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase()
