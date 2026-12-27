"use client"

import { useState } from "react"
import Link from "next/link"
import { UploadIcon } from "lucide-react"
import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { Facts } from "@/components/common/facts"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  BankAccountsDocument,
  BankOverviewDocument,
  type BankAccountsQuery,
  type BankOverviewQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { formatDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { BankMatches } from "./bank-matches"
import { BankSorting } from "./bank-sorting"
import { BankSuggestions } from "./bank-suggestions"
import { LoadDialog, StatementsDialog } from "./statement-dialogs"

type Account = BankAccountsQuery["bankAccounts"][number]
type Overview = NonNullable<BankOverviewQuery["bankOverview"]>

/**
 * The bank's own statement beside our books. One bank account holds the money of every branch, so
 * this always covers the whole organisation.
 */
export function BankScreen() {
  const { settings, canEverywhere } = useWorkspace()
  const allowed = canEverywhere("bank.view")
  const accounts = useApi(BankAccountsDocument, { at: settings.at }, { enabled: allowed })
  const [{ account: chosen }, setPlace] = useQueryStates({ account: parseAsString })
  if (!allowed) return <NoAccess what="bank statements" />
  if (accounts.isPending) return <Skeleton className="h-96" />
  if (accounts.isError)
    return <LoadError error={accounts.error} onRetry={() => accounts.refetch()} />
  const rows = accounts.data.bankAccounts
  const account =
    rows.find((row) => row.id === chosen) ?? rows.find((row) => row.lastDay) ?? rows[0]
  if (!account)
    return (
      <ListEmpty
        title="No bank account yet"
        hint="Add an account to the chart of accounts and mark that it holds money."
      />
    )
  return (
    // Starts afresh for another account, so nothing chosen in one can reach the other.
    <BankAccountView
      key={account.id}
      account={account}
      accounts={rows}
      onAccount={(id) => void setPlace({ account: id })}
    />
  )
}

const VIEWS = ["open", "matched"] as const

function BankAccountView({
  account,
  accounts,
  onAccount,
}: {
  account: Account
  accounts: Account[]
  onAccount: (id: string) => void
}) {
  const { settings, basePath, canEverywhere } = useWorkspace()
  const [dialog, setDialog] = useState<"load" | "files" | null>(null)
  const [{ view }, setView] = useQueryStates({
    view: parseAsStringLiteral(VIEWS).withDefault("open"),
  })
  const overview = useApi(BankOverviewDocument, {
    at: settings.at,
    accountId: account.id,
  })
  const loadButton = canEverywhere("bank.add") && (
    <Button onClick={() => setDialog("load")}>
      <UploadIcon /> Load statement
    </Button>
  )

  return (
    <div className="flex max-w-6xl flex-col gap-8">
      <PageHeader
        title="Bank matching"
        description={
          accounts.length === 1
            ? `The bank's statement of "${account.name}" beside our books`
            : "The bank's own statement beside our books"
        }
      >
        {account.lastDay && (
          <Button variant="outline" onClick={() => setDialog("files")}>
            Statements
          </Button>
        )}
        {loadButton}
      </PageHeader>
      {accounts.length > 1 && (
        <Field className="w-72 max-w-full">
          <FieldLabel htmlFor="account">Bank account</FieldLabel>
          <Select value={account.id} onValueChange={onAccount}>
            <SelectTrigger id="account" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {accounts.map((row) => (
                <SelectItem key={row.id} value={row.id}>
                  {row.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      {overview.isPending && <Skeleton className="h-28" />}
      {overview.isError && (
        <LoadError error={overview.error} onRetry={() => overview.refetch()} />
      )}
      {overview.data && !overview.data.bankOverview && (
        <ListEmpty
          title="No statement yet"
          hint={
            canEverywhere("bank.add")
              ? "Download a statement from your bank's website as CSV, and load it here."
              : "Somebody who keeps the books has to load one first."
          }
        />
      )}
      {overview.data?.bankOverview && (
        <>
          <Comparison
            overview={overview.data.bankOverview}
            reportPath={`${basePath}/reports/bankMatching`}
          />
          <Tabs
            value={view}
            onValueChange={(value) =>
              void setView({ view: value as (typeof VIEWS)[number] })
            }
            className="gap-6"
          >
            <TabsList>
              <TabsTrigger value="open" className="px-2.5">
                To match
              </TabsTrigger>
              <TabsTrigger value="matched" className="px-2.5">
                Matched
              </TabsTrigger>
            </TabsList>
            <TabsContent value="open" className="flex flex-col gap-8">
              <BankSuggestions accountId={account.id} />
              <BankSorting accountId={account.id} />
            </TabsContent>
            <TabsContent value="matched">
              <BankMatches accountId={account.id} />
            </TabsContent>
          </Tabs>
        </>
      )}
      {dialog === "load" && (
        <LoadDialog account={account} onClose={() => setDialog(null)} />
      )}
      {dialog === "files" && (
        <StatementsDialog account={account} onClose={() => setDialog(null)} />
      )}
    </div>
  )
}

/** Why the two balances differ. The parts always add up to the whole difference. */
function Comparison({
  overview,
  reportPath,
}: {
  overview: Overview
  reportPath: string
}) {
  const { day, atBank, inBooks, onlyBank, onlyBooks, before } = overview
  const difference = atBank - inBooks
  const isDone = onlyBank.count === 0 && onlyBooks.count === 0 && before === 0
  const part = ({ count, amount }: Overview["onlyBank"]) =>
    count === 0 ? "Nothing" : `${formatMoney(amount)} in ${count}`
  return (
    <section className="flex flex-col gap-4 rounded-xl bg-muted p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">
          {isDone
            ? `Everything is matched up to ${formatDate(day)}`
            : difference === 0
              ? `Both say the same on ${formatDate(day)}, but some lines are open`
              : `On ${formatDate(day)} the bank has ${formatMoney(Math.abs(difference))} ${difference > 0 ? "more" : "less"} than our books`}
        </h2>
        <Link
          href={`${reportPath}?to=${day}`}
          className="text-sm underline underline-offset-4"
        >
          Print this
        </Link>
      </div>
      <Facts
        className="sm:grid-cols-4"
        facts={[
          { label: "At the bank", value: formatMoney(atBank) },
          { label: "In our books", value: formatMoney(inBooks) },
          { label: "Only at the bank", value: part(onlyBank) },
          { label: "Only in our books", value: part(onlyBooks) },
        ]}
      />
      {before !== 0 && (
        <p className="max-w-prose text-sm text-muted-foreground">
          {formatMoney(Math.abs(before))} of the difference is from before the first
          statement, which starts on {formatDate(overview.firstDay)}. Load an older
          statement, or match older entries.
        </p>
      )}
    </section>
  )
}
