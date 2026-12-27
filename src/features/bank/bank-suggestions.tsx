"use client"

import { ArrowLeftRightIcon } from "lucide-react"
import { DividedList } from "@/components/common/divided-list"
import { LoadError } from "@/components/common/load-error"
import { SubmitButton } from "@/components/common/submit-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Item } from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  BankSuggestionsDocument,
  MatchBankLinesDocument,
  type BankSuggestionsQuery,
  type SuggestionReason,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { EntryWords, LineWords, Moved } from "./bank-rows"

type Suggestion = BankSuggestionsQuery["bankSuggestions"]["rows"][number]

const REASONS: Record<SuggestionReason, string> = {
  written: "Written for this line",
  reference: "Same reference",
  amount: "Only one with this amount",
  cancelled: "Cancel each other",
}

const toMatch = ({ lines, entries }: Suggestion) => ({
  lineIds: lines.map((line) => line.id),
  entries: entries.map(({ entryId, lineNumber }) => ({ entryId, lineNumber })),
})

/** What clearly belongs together. A person still has to say yes. */
export function BankSuggestions({ accountId }: { accountId: string }) {
  const { settings, basePath, canEverywhere } = useWorkspace()
  const { at } = settings
  const suggestions = useApi(BankSuggestionsDocument, { at, accountId })
  const match = useChange(MatchBankLinesDocument, "Matched")
  if (suggestions.isError)
    return <LoadError error={suggestions.error} onRetry={() => suggestions.refetch()} />
  const { rows, total } = suggestions.data?.bankSuggestions ?? { rows: [], total: 0 }
  if (rows.length === 0) return null
  const canMatch = canEverywhere("bank.edit")
  const send = (chosen: Suggestion[]) =>
    match.mutate({ at, accountId, matches: chosen.map(toMatch) })

  return (
    <section>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">These belong together</h2>
          <p className="text-sm text-muted-foreground">
            {total > rows.length
              ? `The first ${rows.length} of ${total}. The bank's line comes first, then ours.`
              : "The bank's line comes first, then the entry in our books."}
          </p>
        </div>
        {canMatch && (
          <SubmitButton
            type="button"
            size="default"
            pending={match.isPending}
            onClick={() => send(rows)}
          >
            {rows.length === 1 ? "Match it" : `Match all ${rows.length}`}
          </SubmitButton>
        )}
      </div>
      <DividedList>
        {rows.map((row) => (
          <Item key={row.entries[0].id} className="px-1 py-3">
            <div className="grid min-w-0 flex-1 items-center gap-x-4 gap-y-2 lg:grid-cols-[1fr_auto_1fr]">
              {row.lines.length > 0 ? (
                row.lines.map((line) => (
                  <div key={line.id} className="flex min-w-0 items-start gap-3">
                    <LineWords line={line} />
                    <Moved amount={line.amount} />
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">
                  Never reached the bank, because one cancels the other
                </p>
              )}
              <ArrowLeftRightIcon
                aria-hidden
                className="size-4 text-muted-foreground max-lg:hidden"
              />
              <div className="flex min-w-0 flex-col gap-2">
                {row.entries.map((entry) => (
                  <div key={entry.id} className="flex min-w-0 items-start gap-3">
                    <EntryWords entry={entry} basePath={basePath} />
                    {row.lines.length === 0 && <Moved amount={entry.amount} />}
                  </div>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3 max-lg:w-full max-lg:justify-between lg:w-64 lg:justify-end">
              <Badge variant="secondary">{REASONS[row.reason]}</Badge>
              {canMatch && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={match.isPending}
                  onClick={() => send([row])}
                  aria-label={`Match ${row.lines[0]?.description || row.entries[0].memo}`}
                >
                  Match
                </Button>
              )}
            </div>
          </Item>
        ))}
      </DividedList>
    </section>
  )
}
