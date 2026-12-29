import {
  CheckIcon,
  CircleDotIcon,
  CircleIcon,
  LockIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"

export type LineState = "done" | "current" | "later" | "stopped" | "locked"
export type LineStep = { title: string; text?: string; state: LineState }

const LOOK: Record<LineState, { icon: LucideIcon; label: string; className: string }> = {
  done: {
    icon: CheckIcon,
    label: "Done",
    className: "bg-primary text-primary-foreground",
  },
  current: {
    icon: CircleDotIcon,
    label: "Now",
    className: "bg-primary/10 text-primary ring-2 ring-primary",
  },
  later: {
    icon: CircleIcon,
    label: "Later",
    className: "bg-muted text-muted-foreground",
  },
  stopped: {
    icon: XIcon,
    label: "Stopped here",
    className: "bg-destructive/10 text-destructive",
  },
  locked: { icon: LockIcon, label: "Locked", className: "bg-due/12 text-due" },
}

/** What has happened and what comes next: across on a wide screen, down on a phone. */
export function StepLine({ steps }: { steps: LineStep[] }) {
  return (
    <ol className="flex flex-col sm:flex-row">
      {steps.map((step, index) => {
        const { icon: Icon, label, className } = LOOK[step.state]
        const last = index === steps.length - 1
        return (
          <li
            key={index}
            className={cn(
              "relative flex min-w-0 flex-1 gap-3 pb-5 last:pb-0 sm:flex-col sm:pr-4 sm:pb-0",
              step.state === "later" && "text-muted-foreground"
            )}
          >
            {!last && (
              <span
                aria-hidden
                className={cn(
                  "absolute top-7 bottom-0 left-3.5 w-px sm:top-3.5 sm:right-0 sm:bottom-auto sm:left-7 sm:h-px sm:w-auto",
                  step.state === "done" ? "bg-primary" : "bg-border"
                )}
              />
            )}
            <span
              className={cn(
                "relative grid size-7 shrink-0 place-items-center rounded-full",
                className
              )}
            >
              <Icon className="size-4" aria-label={label} />
            </span>
            <span className="min-w-0 text-sm">
              <span className="block font-medium break-words">{step.title}</span>
              {step.text && (
                <span className="block break-words text-muted-foreground">
                  {step.text}
                </span>
              )}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
