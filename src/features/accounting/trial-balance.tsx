"use client"

import { useState } from "react"
import Link from "next/link"
import { CircleCheckIcon } from "lucide-react"
import { DayField } from "@/components/common/day-field"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { TrialBalanceDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { todayInIndia } from "@/shared/dates"
import { formatMoney, type Paise } from "@/shared/money"

export function TrialBalance() {
  const { at, basePath, branch, can } = useWorkspace()
  const [on, setOn] = useState(todayInIndia())
  const allowed = can("trialBalance.view")
  const report = useApi(TrialBalanceDocument, { at, on }, { enabled: allowed })
  if (!allowed) return <NoAccess what="accounting" />
  const balance = report.data?.trialBalance
  const amount = (value: Paise) => (value === 0 ? "" : formatMoney(value))

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        title="Trial balance"
        description={branch ? `Only ${branch.name}` : "All your branches together"}
      />
      <DayField id="on" label="On" value={on} onChange={setOn} />
      {report.isPending && <Skeleton className="h-72" />}
      {report.isError && (
        <LoadError error={report.error} onRetry={() => report.refetch()} />
      )}
      {balance && balance.rows.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nothing was posted up to this day.
        </p>
      )}
      {balance && balance.rows.length > 0 && (
        <>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Account</TableHead>
                <TableHead className="text-right">Debit</TableHead>
                <TableHead className="text-right">Credit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {balance.rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="whitespace-normal">
                    <span className="mr-2 text-muted-foreground">{row.code}</span>
                    <Link
                      href={`${basePath}/accounting/accounts/${row.id}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {row.name}
                    </Link>
                  </TableCell>
                  <TableCell className="text-right">{amount(row.debit)}</TableCell>
                  <TableCell className="text-right">{amount(row.credit)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter className="bg-transparent">
              <TableRow className="hover:bg-transparent">
                <TableCell>Total</TableCell>
                <TableCell className="text-right">{formatMoney(balance.debit)}</TableCell>
                <TableCell className="text-right">
                  {formatMoney(balance.credit)}
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
          {balance.debit === balance.credit && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CircleCheckIcon className="size-4 text-primary" aria-hidden /> Debits and
              credits are equal.
            </p>
          )}
        </>
      )}
    </div>
  )
}
