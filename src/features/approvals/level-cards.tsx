import { ClockIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import type { RecordApprovalsQuery } from "@/graphql/generated/graphql"
import { cn } from "@/lib/utils"
import { describeMinutes } from "@/shared/approvals/time"
import { formatMoment } from "@/shared/moments"

export type Level = RecordApprovalsQuery["recordApprovals"][number]["steps"][number]

const STATES: Record<string, { label: string; className?: string }> = {
  done: { label: "Approved", className: "bg-primary/10 text-primary" },
  current: { label: "Waiting" },
  later: { label: "Not started", className: "text-muted-foreground" },
  stopped: { label: "Stopped here", className: "bg-destructive/10 text-destructive" },
  locked: { label: "Time over", className: "bg-due/12 text-due" },
}

export function describePerson(person: Level["people"][number]): string {
  if (!person.decision)
    return person.escalated
      ? `${person.name}, asked because nobody else decided`
      : person.name
  const who = person.decidedBy ? `${person.decidedBy} for ${person.name}` : person.name
  const when = person.at ? `, ${formatMoment(person.at)}` : ""
  return `${who} ${person.decision}${when}${person.comment ? `: "${person.comment}"` : ""}`
}

/** One card for each level: who, how long, what to look at, and what they said. */
export function LevelCards({ steps }: { steps: Level[] }) {
  return (
    <ol className="grid gap-3 sm:grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]">
      {steps.map((step, index) => (
        <li key={index} className="flex flex-col gap-2 rounded-xl border p-4 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold">Level {index + 1}</span>
            <Badge variant="secondary" className={cn(STATES[step.state].className)}>
              {STATES[step.state].label}
            </Badge>
          </div>
          <p className="font-medium">{step.label}</p>
          {step.people.length > 0 && (
            <ul className="flex flex-col gap-1 text-muted-foreground">
              {step.people.map((person, position) => (
                <li key={position}>{describePerson(person)}</li>
              ))}
            </ul>
          )}
          {step.note && <p className="text-muted-foreground">To check: {step.note}</p>}
          {step.minutes != null && (
            <p className="flex items-center gap-1.5 text-muted-foreground">
              <ClockIcon className="size-4" aria-hidden /> {describeMinutes(step.minutes)}
            </p>
          )}
        </li>
      ))}
    </ol>
  )
}
