"use client"

import Link from "next/link"
import { PrinterIcon, TriangleAlertIcon } from "lucide-react"
import { BackLink } from "@/components/common/back-link"
import { Facts } from "@/components/common/facts"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { OrganisationLogo } from "@/components/common/organisation-logo"
import { PageHeader } from "@/components/common/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableFooter, TableRow } from "@/components/ui/table"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  MyPayslipDocument,
  PayslipDocument,
  type PayslipQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { formatDate, formatMonth } from "@/shared/dates"
import { amountInWords, formatMoney } from "@/shared/money"
import { formatDays } from "@/shared/people/half-days"

type Slip = PayslipQuery["payslip"]

/** For payroll. Employees read their own at MyPayslipPage. */
export function PayslipPage({ id }: { id: string }) {
  const { settings, basePath, canEverywhere } = useWorkspace()
  const allowed = settings.can("salary.view")
  const query = useApi(PayslipDocument, { at: settings.at, id }, { enabled: allowed })
  if (!allowed) return <NoAccess what="payslips" />
  if (query.isPending) return <Skeleton className="h-96 max-w-3xl" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const slip = query.data.payslip
  return (
    <PayslipView
      slip={slip}
      back={
        canEverywhere("payroll.edit") ? (
          <BackLink href={`${basePath}/people/payroll/${slip.runId}`}>
            Payroll of {formatMonth(slip.month)}
          </BackLink>
        ) : (
          <BackLink href={`${basePath}/people/employees/${slip.employeeId}?show=pay`}>
            {slip.name}
          </BackLink>
        )
      }
      personHref={`${basePath}/people/employees/${slip.employeeId}?show=pay`}
    />
  )
}

export function MyPayslipPage({ id }: { id: string }) {
  const { settings, basePath } = useWorkspace()
  const query = useApi(MyPayslipDocument, { at: settings.at, id })
  if (query.isPending) return <Skeleton className="h-96 max-w-3xl" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  return (
    <PayslipView
      slip={query.data.myPayslip}
      back={<BackLink href={`${basePath}/people/me`}>My work</BackLink>}
    />
  )
}

function PayslipView({
  slip,
  back,
  personHref,
}: {
  slip: Slip
  back: React.ReactNode
  /** Only for people who may look at the pay of others. */
  personHref?: string
}) {
  const paidHalves = slip.employedHalves - slip.unpaidHalves
  return (
    <>
      <div className="flex max-w-3xl flex-col gap-8 print:hidden">
        <div>
          {back}
          <PageHeader
            title={`${slip.name}, ${formatMonth(slip.month)}`}
            description={`${slip.jobTitle}, ${slip.branch}, ${slip.code}`}
          >
            {personHref && (
              <Button variant="ghost" asChild>
                <Link href={personHref}>Open employee</Link>
              </Button>
            )}
            {slip.finished ? (
              <Button variant="outline" onClick={() => window.print()}>
                <PrinterIcon /> Print or PDF
              </Button>
            ) : (
              <Badge variant="secondary">Draft</Badge>
            )}
          </PageHeader>
        </div>
        {slip.warnings.length > 0 && (
          <Alert>
            <TriangleAlertIcon className="text-due" />
            <AlertTitle>Please check</AlertTitle>
            <AlertDescription>
              {slip.warnings.map((warning) => (
                <p key={warning}>{warning}</p>
              ))}
            </AlertDescription>
          </Alert>
        )}
        <div>
          <p className="text-sm text-muted-foreground">Net pay</p>
          <p className="mt-1 text-4xl font-semibold tracking-tight">
            {formatMoney(slip.net)}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            for {formatDays(paidHalves)}
            {slip.unpaidHalves > 0 && `, ${formatDays(slip.unpaidHalves)} without pay`}
          </p>
        </div>
        <div className="grid gap-8 md:grid-cols-2">
          <Lines slip={slip} kind="earning" title="Earned" total={slip.gross} />
          <Lines
            slip={slip}
            kind="deduction"
            title="Taken off"
            total={slip.gross - slip.net}
          />
        </div>
        <section>
          <h2 className="mb-3 text-lg font-semibold tracking-tight">
            What the company pays on top
          </h2>
          <Facts
            facts={[
              { label: "PF, pension and insurance", value: formatMoney(slip.employerPf) },
              { label: "ESI", value: formatMoney(slip.employerEsi) },
              { label: "Together with the pay", value: formatMoney(slip.cost) },
            ]}
          />
        </section>
        <section>
          <h2 className="mb-3 text-lg font-semibold tracking-tight">
            This financial year, since payroll began here
          </h2>
          <Facts className="sm:grid-cols-4" facts={yearFacts(slip)} />
        </section>
      </div>
      <PrintedPayslip slip={slip} />
    </>
  )
}

const yearFacts = ({ year }: Slip) => [
  { label: "Earned", value: formatMoney(year.gross) },
  { label: "PF", value: formatMoney(year.pf) },
  { label: "Income tax", value: formatMoney(year.incomeTax) },
  { label: "Net pay", value: formatMoney(year.net) },
]

function Lines({
  slip,
  kind,
  title,
  total,
}: {
  slip: Slip
  kind: "earning" | "deduction"
  title: string
  total: number
}) {
  const lines = slip.lines.filter((line) => line.kind === kind)
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">{title}</h2>
      <LineTable lines={lines} total={total} />
    </section>
  )
}

function LineTable({
  lines,
  total,
  className,
}: {
  lines: Slip["lines"]
  total: number
  className?: string
}) {
  return (
    <Table className={className}>
      <TableBody>
        {lines.map((line, index) => (
          <TableRow key={index} className="hover:bg-transparent">
            <TableCell className="px-1 whitespace-normal">{line.label}</TableCell>
            <TableCell className="px-1 text-right tabular-nums">
              {formatMoney(line.amount)}
            </TableCell>
          </TableRow>
        ))}
        {lines.length === 0 && (
          <TableRow className="hover:bg-transparent">
            <TableCell className="px-1 text-muted-foreground">Nothing</TableCell>
          </TableRow>
        )}
      </TableBody>
      <TableFooter className="bg-transparent">
        <TableRow className="hover:bg-transparent">
          <TableCell className="px-1">Total</TableCell>
          <TableCell className="px-1 text-right tabular-nums">
            {formatMoney(total)}
          </TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  )
}

/** The payslip on paper, seen only when printing. */
function PrintedPayslip({ slip }: { slip: Slip }) {
  const { organisation } = useWorkspace()
  if (!slip.finished) return null
  const { profile } = slip
  const ending = (text: string) => (text ? `ends with ${text}` : null)
  const of = (kind: string) => slip.lines.filter((line) => line.kind === kind)
  return (
    <article className="hidden bg-white text-[11px] text-black print:block">
      <header className="flex justify-between gap-8 border-b border-black pb-4">
        <div className="flex gap-3">
          {organisation.logo && (
            <OrganisationLogo organisation={organisation} className="size-12 border-0" />
          )}
          <div>
            <p className="text-base font-semibold">{organisation.name}</p>
            <p className="max-w-72">{slip.address}</p>
          </div>
        </div>
        <div className="text-right">
          <h1 className="text-xl font-semibold">Payslip</h1>
          <p>{formatMonth(slip.month)}</p>
        </div>
      </header>
      <Facts
        className="grid-cols-4 py-4 text-[11px] sm:grid-cols-4 [&_dt]:text-black"
        facts={[
          { label: "Name", value: slip.name },
          { label: "Employee code", value: slip.code },
          { label: "Job", value: slip.jobTitle },
          { label: "Department", value: slip.department ?? null },
          { label: "First day", value: formatDate(slip.joinedOn) },
          { label: "Days paid", value: (slip.employedHalves - slip.unpaidHalves) / 2 },
          { label: "Days without pay", value: slip.unpaidHalves / 2 },
          { label: "PAN", value: ending(profile.panEnd) },
          { label: "UAN", value: profile.uan },
          { label: "ESI number", value: profile.esiNumber },
          { label: "Bank account", value: ending(profile.accountEnd) },
        ]}
      />
      <div className="grid grid-cols-2 gap-8">
        <div>
          <h2 className="font-semibold">Earned</h2>
          <LineTable className="text-[11px]" lines={of("earning")} total={slip.gross} />
        </div>
        <div>
          <h2 className="font-semibold">Taken off</h2>
          <LineTable
            className="text-[11px]"
            lines={of("deduction")}
            total={slip.gross - slip.net}
          />
        </div>
      </div>
      <div className="my-4 border-y border-black py-3">
        <p className="text-base font-semibold">Net pay: {formatMoney(slip.net)}</p>
        <p>{amountInWords(slip.net)}</p>
      </div>
      <Facts
        className="grid-cols-4 text-[11px] sm:grid-cols-4 [&_dt]:text-black"
        facts={[
          { label: "PF from the company", value: formatMoney(slip.employerPf) },
          { label: "ESI from the company", value: formatMoney(slip.employerEsi) },
          { label: "Earned here this year", value: formatMoney(slip.year.gross) },
          { label: "Income tax here this year", value: formatMoney(slip.year.incomeTax) },
        ]}
      />
      <p className="mt-6 text-[10px]">
        Made by the payroll system of {organisation.name}. It is valid without a
        signature.
      </p>
    </article>
  )
}
