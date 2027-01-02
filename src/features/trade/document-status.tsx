import { Badge } from "@/components/ui/badge"
import { daysBetween, formatDate, todayInIndia } from "@/shared/dates"
import { DOCUMENT_KINDS, isNote, type DocumentKind } from "@/shared/trade/document-kinds"
import type { DocumentStatus } from "@/graphql/generated/graphql"

type Facts = {
  kind: DocumentKind
  status: DocumentStatus
  dueDate: string
  total: number
  settled: number
  /** The part of it that was held back as tax, before anything was paid. */
  tds: number
  /** Written off, at least in part, because the money will never come. */
  lost: boolean
}

const STATES = {
  draft: { label: "Draft", className: "text-muted-foreground" },
  approval: { label: "In approval", className: "" },
  open: { label: "Open", className: "bg-accent text-accent-foreground" },
  partial: { label: "Part paid", className: "bg-accent text-accent-foreground" },
  overdue: { label: "Overdue", className: "bg-due/12 text-due" },
  paid: { label: "Paid", className: "bg-primary/10 text-primary" },
  lost: { label: "Written off", className: "text-muted-foreground" },
  used: { label: "Used", className: "bg-primary/10 text-primary" },
  closed: { label: "Done", className: "bg-primary/10 text-primary" },
  cancelled: { label: "Cancelled", className: "text-muted-foreground line-through" },
  discarded: { label: "Discarded", className: "text-muted-foreground line-through" },
}

export const isLate = (document: Facts) =>
  document.status === "open" &&
  DOCUMENT_KINDS[document.kind].posts &&
  !isNote(document.kind) &&
  document.settled < document.total &&
  document.dueDate < todayInIndia()

/** What a person wants to know: paid, late or still open. The API stores only that it is open. */
export function documentState(document: Facts): keyof typeof STATES {
  const { kind, status, settled, total, tds } = document
  if (status !== "open" || !DOCUMENT_KINDS[kind].posts) return status
  if (settled >= total) return isNote(kind) ? "used" : document.lost ? "lost" : "paid"
  if (isLate(document)) return "overdue"
  return settled > tds && !isNote(kind) ? "partial" : "open"
}

export const documentStateText = (document: Facts) =>
  STATES[documentState(document)].label

export function DocumentStatusBadge({ document }: { document: Facts }) {
  const { label, className } = STATES[documentState(document)]
  return (
    <Badge variant="secondary" className={className}>
      {label}
    </Badge>
  )
}

export function DueDate({ document }: { document: Facts }) {
  if (!isLate(document)) return formatDate(document.dueDate)
  const days = daysBetween(document.dueDate, todayInIndia())
  return (
    <span className="font-medium text-due">
      {days} {days === 1 ? "day" : "days"} late
    </span>
  )
}
