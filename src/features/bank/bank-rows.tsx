import Link from "next/link"
import { ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { cn } from "@/lib/utils"
import { formatDate } from "@/shared/dates"
import { formatMoney, type Paise } from "@/shared/money"

export type LineText = { date: string; description: string; reference?: string }
export type EntryText = {
  date: string
  number: string
  memo: string
  branch: string
  link?: string | null
}

/** Money in has a plus, so the direction never depends on color alone. */
export function Moved({ amount, className }: { amount: Paise; className?: string }) {
  return (
    <span className={cn("shrink-0 text-sm font-medium tabular-nums", className)}>
      {amount > 0 && "+"}
      {formatMoney(amount)}
    </span>
  )
}

export function LineWords({ line }: { line: LineText }) {
  return (
    <ItemContent className="min-w-0">
      <ItemTitle className="line-clamp-2 break-words">
        {line.description || "No text from the bank"}
      </ItemTitle>
      <ItemDescription className="line-clamp-1">
        {formatDate(line.date)}
        {line.reference && `, ${line.reference}`}
      </ItemDescription>
    </ItemContent>
  )
}

export function EntryWords({ entry, basePath }: { entry: EntryText; basePath: string }) {
  return (
    <ItemContent className="min-w-0">
      <ItemTitle className="line-clamp-2 break-words">{entry.memo}</ItemTitle>
      <ItemDescription className="line-clamp-1">
        {formatDate(entry.date)},{" "}
        {entry.link ? (
          <Link
            href={`${basePath}${entry.link}`}
            className="underline-offset-4 hover:underline"
          >
            {entry.number}
          </Link>
        ) : (
          entry.number
        )}
        , {entry.branch}
      </ItemDescription>
    </ItemContent>
  )
}
