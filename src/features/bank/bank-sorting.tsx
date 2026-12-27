"use client"

import { useDeferredValue, useState } from "react"
import Link from "next/link"
import { SearchIcon } from "lucide-react"
import { DividedList } from "@/components/common/divided-list"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { SubmitButton } from "@/components/common/submit-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel } from "@/components/ui/field"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Item } from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { ViewTab } from "@/components/common/view-tab"
import { Tabs, TabsList } from "@/components/ui/tabs"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  BankSuggestionsDocument,
  MatchBankLinesDocument,
  OpenBankLinesDocument,
  OpenBookEntriesDocument,
  type OpenBankLinesQuery,
  type OpenBookEntriesQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { cn } from "@/lib/utils"
import { formatMoney, sum } from "@/shared/money"
import { EntryWords, LineWords, Moved } from "./bank-rows"
import { WriteEntryDialog } from "./write-entry-dialog"

type Line = OpenBankLinesQuery["openBankLines"]["rows"][number]
type Entry = OpenBookEntriesQuery["openBookEntries"]["rows"][number]

const STEP = 25
/** The API gives no more at once. Matching makes room for the next ones. */
const MOST = 100

/** Both sides beside each other. A person ticks what belongs together until nothing is apart. */
export function BankSorting({ accountId }: { accountId: string }) {
  const { settings, canEverywhere } = useWorkspace()
  const { at } = settings
  const [side, setSide] = useState<"bank" | "books">("bank")
  // Chosen rows stay chosen when a search hides them.
  const [lines, setLines] = useState<Line[]>([])
  const [entries, setEntries] = useState<Entry[]>([])
  const [writing, setWriting] = useState<Line | null>(null)
  const match = useChange(MatchBankLinesDocument, "Matched")
  const canMatch = canEverywhere("bank.edit")
  const suggestions = useApi(BankSuggestionsDocument, { at, accountId })
  const suggested = suggestions.data?.bankSuggestions.total ?? 0
  const clear = () => {
    setLines([])
    setEntries([])
  }
  const [atBank, inBooks] = [lines, entries].map((rows) =>
    sum(rows.map((row) => row.amount))
  )
  const apart = atBank - inBooks
  const count = lines.length + entries.length

  return (
    <section>
      <h2 className="text-lg font-semibold tracking-tight">Still to sort out</h2>
      <p className="mb-3 text-sm text-muted-foreground">
        {canMatch
          ? "Tick what belongs together on both sides. Several lines can go with one entry."
          : "What only one of the two sides has."}
        {suggested > 0 &&
          " The suggestions above are also in here until they are matched."}
      </p>
      <Tabs
        value={side}
        onValueChange={(value) => setSide(value as "bank" | "books")}
        className="mb-3 lg:hidden"
      >
        <TabsList className="w-full">
          <ViewTab value="bank">At the bank</ViewTab>
          <ViewTab value="books">In our books</ViewTab>
        </TabsList>
      </Tabs>
      <div className="grid gap-8 lg:grid-cols-2">
        <Lines
          accountId={accountId}
          chosen={lines}
          onChange={canMatch ? setLines : undefined}
          className={side === "bank" ? "" : "max-lg:hidden"}
        />
        <Entries
          accountId={accountId}
          fits={lines.length > 0 ? atBank : null}
          chosen={entries}
          onChange={canMatch ? setEntries : undefined}
          className={side === "books" ? "" : "max-lg:hidden"}
        />
      </div>
      {count > 0 && (
        <div
          role="region"
          aria-label="What you chose"
          className="sticky bottom-4 z-10 mt-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl border bg-popover p-3 pl-4 shadow-lg"
        >
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <Total label="Bank" amount={atBank} />
            <Total label="Books" amount={inBooks} />
            <div>
              <dt className="sr-only">Difference</dt>
              <dd
                aria-live="polite"
                className={cn("font-medium", apart !== 0 && "text-due")}
              >
                {apart === 0 ? "They agree" : `${formatMoney(Math.abs(apart))} apart`}
              </dd>
            </div>
          </dl>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={clear}>
              Clear
            </Button>
            {lines.length === 1 &&
              entries.length === 0 &&
              settings.can("journal.add") && (
                <Button variant="outline" onClick={() => setWriting(lines[0])}>
                  Write into the books
                </Button>
              )}
            <SubmitButton
              type="button"
              size="default"
              pending={match.isPending}
              disabled={match.isPending || apart !== 0 || count < 2}
              onClick={() =>
                match.mutate(
                  {
                    at,
                    accountId,
                    matches: [
                      {
                        lineIds: lines.map((line) => line.id),
                        entries: entries.map(({ entryId, lineNumber }) => ({
                          entryId,
                          lineNumber,
                        })),
                      },
                    ],
                  },
                  // Also after a problem, because then somebody else changed what was chosen.
                  { onSettled: clear }
                )
              }
            >
              Match
            </SubmitButton>
          </div>
        </div>
      )}
      {writing && (
        <WriteEntryDialog
          bankAccountId={accountId}
          line={writing}
          onDone={() => {
            setWriting(null)
            clear()
          }}
          onClose={() => setWriting(null)}
        />
      )}
    </section>
  )
}

const Total = ({ label, amount }: { label: string; amount: number }) => (
  <div className="flex gap-2">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="font-medium tabular-nums">{formatMoney(amount)}</dd>
  </div>
)

type ColumnProps<Row> = {
  accountId: string
  chosen: Row[]
  /** Left out for people who may only look. */
  onChange?: (rows: Row[]) => void
  className: string
}

function Lines({ accountId, chosen, onChange, className }: ColumnProps<Line>) {
  const { settings, basePath } = useWorkspace()
  const { at } = settings
  const [search, setSearch] = useState("")
  const [first, setFirst] = useState(STEP)
  const query = useApi(
    OpenBankLinesDocument,
    { at, accountId, first, search: useDeferredValue(search.trim()) || null },
    { keepPrevious: true }
  )
  const page = query.data?.openBankLines
  return (
    <Column
      title="At the bank, not in our books"
      total={page?.total}
      shown={page?.rows.length ?? 0}
      search={search}
      onSearch={setSearch}
      searchLabel="Search bank lines"
      onMore={first < MOST ? () => setFirst(first + STEP) : undefined}
      query={query}
      className={className}
      empty="Our books have everything the bank did."
    >
      {page?.rows.map((line) => (
        <Choice
          key={line.id}
          isChosen={chosen.some((row) => row.id === line.id)}
          onToggle={
            onChange &&
            !line.waitingJournalId &&
            ((isChosen) =>
              onChange(
                isChosen ? [...chosen, line] : chosen.filter((row) => row.id !== line.id)
              ))
          }
        >
          <LineWords line={line} />
          <div className="flex shrink-0 flex-col items-end gap-1">
            <Moved amount={line.amount} />
            {line.waitingJournalId && (
              <Badge variant="secondary" asChild>
                <Link href={`${basePath}/accounting/journals/${line.waitingJournalId}`}>
                  Journal not posted yet
                </Link>
              </Badge>
            )}
          </div>
        </Choice>
      ))}
    </Column>
  )
}

function Entries({
  accountId,
  fits,
  chosen,
  onChange,
  className,
}: ColumnProps<Entry> & {
  /** Entries of this amount come first. */
  fits: number | null
}) {
  const { settings, basePath } = useWorkspace()
  const { at } = settings
  const [search, setSearch] = useState("")
  const [first, setFirst] = useState(STEP)
  const [everyDay, setEveryDay] = useState(false)
  const query = useApi(
    OpenBookEntriesDocument,
    {
      at,
      accountId,
      first,
      search: useDeferredValue(search.trim()) || null,
      fits,
      everyDay,
    },
    { keepPrevious: true }
  )
  const page = query.data?.openBookEntries
  return (
    <Column
      title="In our books, not at the bank"
      total={page?.total}
      shown={page?.rows.length ?? 0}
      search={search}
      onSearch={setSearch}
      searchLabel="Search entries"
      onMore={first < MOST ? () => setFirst(first + STEP) : undefined}
      query={query}
      className={className}
      empty="The bank has everything that is in our books for these days."
      extra={
        <Field orientation="horizontal" className="w-auto">
          <Switch id="every-day" checked={everyDay} onCheckedChange={setEveryDay} />
          <FieldLabel htmlFor="every-day" className="font-normal">
            Also days before and after the statements
          </FieldLabel>
        </Field>
      }
    >
      {page?.rows.map((entry) => (
        <Choice
          key={entry.id}
          isChosen={chosen.some((row) => row.id === entry.id)}
          onToggle={
            onChange &&
            ((isChosen) =>
              onChange(
                isChosen
                  ? [...chosen, entry]
                  : chosen.filter((row) => row.id !== entry.id)
              ))
          }
        >
          <EntryWords entry={entry} basePath={basePath} />
          <div className="flex shrink-0 flex-col items-end gap-1">
            <Moved amount={entry.amount} />
            {fits === entry.amount && <Badge variant="secondary">Same amount</Badge>}
          </div>
        </Choice>
      ))}
    </Column>
  )
}

/** One row to tick. The whole row is its label. */
function Choice({
  isChosen,
  onToggle,
  children,
}: {
  isChosen: boolean
  onToggle?: ((isChosen: boolean) => void) | false
  children: React.ReactNode
}) {
  return (
    <Item asChild className="flex-nowrap items-start px-1 py-3 has-data-checked:bg-muted">
      <label className={onToggle ? "cursor-pointer" : ""}>
        {onToggle !== undefined && (
          <Checkbox
            className="mt-0.5"
            checked={isChosen}
            disabled={!onToggle}
            onCheckedChange={(checked) => onToggle && onToggle(checked === true)}
          />
        )}
        {children}
      </label>
    </Item>
  )
}

function Column({
  title,
  total,
  shown,
  search,
  onSearch,
  searchLabel,
  onMore,
  query,
  className,
  empty,
  extra,
  children,
}: {
  title: string
  total?: number
  shown: number
  search: string
  onSearch: (text: string) => void
  searchLabel: string
  onMore?: () => void
  query: {
    isPending: boolean
    isError: boolean
    error: Error | null
    refetch: () => unknown
  }
  className: string
  empty: string
  extra?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-3", className)}>
      <h3 className="font-medium">
        {title}{" "}
        {total !== undefined && (
          <span className="font-normal text-muted-foreground">{total}</span>
        )}
      </h3>
      <InputGroup>
        <InputGroupInput
          type="search"
          aria-label={searchLabel}
          placeholder="Words or amount"
          value={search}
          onChange={(event) => onSearch(event.target.value)}
        />
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
      </InputGroup>
      {extra}
      {query.isPending && <Skeleton className="h-48" />}
      {query.isError && (
        <LoadError error={query.error!} onRetry={() => query.refetch()} />
      )}
      {total === 0 && (
        <ListEmpty
          title={search ? "Nothing found" : "Nothing left here"}
          hint={search ? "Try another word or amount." : empty}
        />
      )}
      {shown > 0 && <DividedList>{children}</DividedList>}
      {total !== undefined && total > shown && (
        <div className="flex flex-col items-center gap-2 text-sm text-muted-foreground">
          {shown} of {total}, oldest first
          {onMore ? (
            <Button variant="outline" size="sm" onClick={onMore}>
              Show more
            </Button>
          ) : (
            <span>Match these or search to see others.</span>
          )}
        </div>
      )}
    </div>
  )
}
