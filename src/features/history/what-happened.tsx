import { ArrowRightIcon } from "lucide-react"
import { actionText } from "./history-text"

type Entry = {
  action: string
  label: string
  changes: { field: string; before?: string | null; after?: string | null }[]
}

/** One history entry in words, with the old and new values. */
export function WhatHappened({ entry }: { entry: Entry }) {
  return (
    <div className="flex max-w-md flex-col gap-1 whitespace-normal">
      <p>
        {actionText(entry.action)}: <b className="font-medium">{entry.label}</b>
      </p>
      {entry.changes.map((change) => (
        <p
          key={change.field}
          className="flex flex-wrap items-center gap-x-1.5 text-muted-foreground"
        >
          {change.field}:{change.before && <s>{change.before}</s>}
          {change.before && (
            <ArrowRightIcon className="size-3.5" aria-label="changed to" />
          )}
          <span className="text-foreground">{change.after ?? "removed"}</span>
        </p>
      ))}
    </div>
  )
}
