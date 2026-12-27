import { Badge } from "@/components/ui/badge"
import type { RequestStatus } from "@/shared/onboarding/company.schema"

export const STATUS_WORDS: Record<RequestStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
}

const LOOKS = { pending: "secondary", approved: "default", rejected: "outline" } as const

export const StatusBadge = ({ status }: { status: RequestStatus }) => (
  <Badge variant={LOOKS[status]}>{STATUS_WORDS[status]}</Badge>
)
