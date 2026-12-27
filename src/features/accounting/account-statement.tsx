"use client"

import Link from "next/link"
import { useInfiniteQuery } from "@tanstack/react-query"
import { ArrowLeftIcon } from "lucide-react"
import { parseAsString, useQueryStates } from "nuqs"
import { DayField } from "@/components/common/day-field"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AccountStatementDocument,
  type AccountStatementQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { formatDate, startOfFinancialYear, todayInIndia } from "@/shared/dates"
import { formatMoney, type Paise } from "@/shared/money"

type Row = AccountStatementQuery["accountStatement"]["rows"][number]

/** "₹500.00 Dr": which side a balance is on, as accountants write it. */
const formatBalance = (net: Paise) =>
  net === 0 ? "Nil" : `${formatMoney(Math.abs(net))} ${net > 0 ? "Dr" : "Cr"}`

export function AccountStatement({ accountId }: { accountId: string }) {
  const { at, basePath, can } = useWorkspace()
  const today = todayInIndia()
  // Reports open this page for their own days.
  const [days, setDays] = useQueryStates({ from: parseAsString, to: parseAsString })
  const read = (day: string | null) =>
    day && /^20\d\d-\d\d-\d\d$/.test(day) ? day : null
  const from = read(days.from) ?? startOfFinancialYear(today)
  const to = read(days.to) ?? today
  const setFrom = (day: string) => void setDays({ from: day })
  const setTo = (day: string) => void setDays({ to: day })
  const allowed = can("account.view")
  const statement = useInfiniteQuery({
    queryKey: ["AccountStatement", at, accountId, from, to],
    queryFn: ({ pageParam }) =>
      callApi(AccountStatementDocument, { at, accountId, from, to, after: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.accountStatement.nextCursor,
    enabled: allowed,
  })
  if (!allowed) return <NoAccess what="accounting" />
  const first = statement.data?.pages[0].accountStatement
  const rows = statement.data?.pages.flatMap((page) => page.accountStatement.rows) ?? []

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Button
          variant="ghost"
          size="sm"
          asChild
          className="mb-3 -ml-2.5 text-muted-foreground"
        >
          <Link href={`${basePath}/accounting/accounts`}>
            <ArrowLeftIcon /> Chart of accounts
          </Link>
        </Button>
        <PageHeader
          title={first ? `${first.account.code} ${first.account.name}` : "Account"}
          description={first && `${formatBalance(first.closing)} on ${formatDate(to)}`}
        />
      </div>
      <div className="flex flex-wrap gap-3">
        <DayField id="from" label="From" value={from} onChange={setFrom} />
        <DayField id="to" label="To" value={to} onChange={setTo} />
      </div>
      {statement.isPending && <Skeleton className="h-72" />}
      {statement.isError && (
        <LoadError error={statement.error} onRetry={() => statement.refetch()} />
      )}
      {first && (
        <>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Date</TableHead>
                <TableHead>What for</TableHead>
                <TableHead className="hidden text-right md:table-cell">Debit</TableHead>
                <TableHead className="hidden text-right md:table-cell">Credit</TableHead>
                <TableHead className="text-right md:hidden">Amount</TableHead>
                <TableHead className="text-right">Balance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow className="hover:bg-transparent">
                <TableCell className="whitespace-normal">{formatDate(from)}</TableCell>
                <TableCell className="text-muted-foreground">Opening balance</TableCell>
                <TableCell className="hidden md:table-cell" />
                <TableCell className="hidden md:table-cell" />
                <TableCell className="md:hidden" />
                <TableCell className="text-right">
                  {formatBalance(first.opening)}
                </TableCell>
              </TableRow>
              {rows.map((row) => (
                <StatementRow key={row.id} row={row} />
              ))}
            </TableBody>
          </Table>
          {rows.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Nothing was posted in these days.
            </p>
          )}
          {statement.hasNextPage && (
            <Button
              variant="outline"
              className="self-center"
              disabled={statement.isFetchingNextPage}
              onClick={() => statement.fetchNextPage()}
            >
              Show more
            </Button>
          )}
        </>
      )}
    </div>
  )
}

function StatementRow({ row }: { row: Row }) {
  const { basePath, branch } = useWorkspace()
  const amount = (value: Paise) => (value === 0 ? "" : formatMoney(value))
  return (
    <TableRow>
      <TableCell className="align-top whitespace-normal">
        {formatDate(row.date)}
      </TableCell>
      <TableCell className="align-top whitespace-normal">
        {row.journalId ? (
          <Link
            href={`${basePath}/accounting/journals/${row.journalId}`}
            className="font-medium underline-offset-4 hover:underline"
          >
            {row.memo}
          </Link>
        ) : (
          row.memo
        )}
        <span className="block text-muted-foreground">
          {row.number}
          {!branch && `, ${row.branch}`}
          {row.note && `, ${row.note}`}
        </span>
      </TableCell>
      <TableCell className="hidden text-right align-top md:table-cell">
        {amount(row.debit)}
      </TableCell>
      <TableCell className="hidden text-right align-top md:table-cell">
        {amount(row.credit)}
      </TableCell>
      <TableCell className="text-right align-top md:hidden">
        {formatBalance(row.debit - row.credit)}
      </TableCell>
      <TableCell className="text-right align-top">{formatBalance(row.balance)}</TableCell>
    </TableRow>
  )
}
