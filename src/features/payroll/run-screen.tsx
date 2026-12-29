"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { TriangleAlertIcon } from "lucide-react"
import { BackLink } from "@/components/common/back-link"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { DividedList } from "@/components/common/divided-list"
import { Facts } from "@/components/common/facts"
import { ListEmpty } from "@/components/common/list-empty"
import { ListToolbar } from "@/components/common/list-toolbar"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { RecordHistory } from "@/features/history/record-history"
import { RecordApproval } from "@/features/approvals/record-approval"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  PayRunDocument,
  PayslipsDocument,
  type PayRunQuery,
  type PayslipsQuery,
  type PayslipView,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useTabState } from "@/lib/use-tab-state"
import { useApi } from "@/lib/use-api"
import { addMonths, formatDate, formatMonth } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { RunActions } from "./run-actions"
import { RunStatusBadge } from "./run-status"

export type PayRun = PayRunQuery["payRun"]
type Row = PayslipsQuery["payslips"]["rows"][number]

export function RunScreen({ id }: { id: string }) {
  const { settings, basePath, canEverywhere } = useWorkspace()
  const allowed = canEverywhere("payroll.edit")
  const query = useApi(PayRunDocument, { at: settings.at, id }, { enabled: allowed })
  if (!allowed) return <NoAccess what="payroll" />
  if (query.isPending) return <Skeleton className="h-96" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const run = query.data.payRun
  return (
    <div className="flex flex-col gap-8">
      <header>
        <BackLink href={`${basePath}/people/payroll`}>Payroll</BackLink>
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>
            <h1 className="flex flex-wrap items-center gap-3 text-lg font-semibold tracking-tight">
              Payroll of {formatMonth(run.month)} <RunStatusBadge status={run.status} />
            </h1>
            <p className="mt-2 text-4xl font-semibold tracking-tight">
              {formatMoney(run.net)}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              to pay out to {run.people} {run.people === 1 ? "person" : "people"}
            </p>
          </div>
          <RunActions run={run} />
        </div>
      </header>
      <RecordApproval kind="payroll" id={run.id} />
      <Attention run={run} />
      <Facts
        className="sm:grid-cols-4"
        facts={[
          { label: "Earned, before deductions", value: formatMoney(run.gross) },
          { label: "Cost for the company", value: formatMoney(run.cost) },
          {
            label: "Still to be paid",
            value: run.status === "finished" ? formatMoney(run.unpaid) : null,
          },
        ]}
      />
      <Payslips run={run} />
      <div className="grid gap-10 lg:grid-cols-2">
        <Government run={run} />
        <Payments payments={run.payments} />
      </div>
      <RecordHistory entityType="payroll" entityId={run.id} />
    </div>
  )
}

function Attention({ run }: { run: PayRun }) {
  if (run.status === "finished") return null
  const points = [
    run.warned > 0 &&
      `${run.warned} ${run.warned === 1 ? "payslip has" : "payslips have"} a note. Look at them before you go on.`,
    run.leftOut.length > 0 &&
      `Not paid, because they have no salary: ${run.leftOut.join(", ")}.`,
  ].filter((point) => typeof point === "string")
  if (points.length === 0) return null
  return (
    <Alert className="max-w-3xl">
      <TriangleAlertIcon className="text-due" />
      <AlertTitle>Please check</AlertTitle>
      <AlertDescription>
        {points.map((point) => (
          <p key={point}>{point}</p>
        ))}
      </AlertDescription>
    </Alert>
  )
}

const VIEWS: { value: PayslipView; label: string }[] = [
  { value: "all", label: "All" },
  { value: "warnings", label: "With a note" },
  { value: "unpaid", label: "Not paid yet" },
]

function Payslips({ run }: { run: PayRun }) {
  const { settings, basePath } = useWorkspace()
  const { at } = settings
  const router = useRouter()
  const [view, setView] = useTabState<PayslipView>("view", "all")
  const list = useRemoteList<"name" | "net">({ id: "name", desc: false })
  const query = useApi(
    PayslipsDocument,
    { at, runId: run.id, view, ...list.variables },
    { keepPrevious: true }
  )
  const page = query.data?.payslips
  const href = (row: Row) => `${basePath}/people/payslips/${row.id}`
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold tracking-tight">Payslips</h2>
      <DataTable
        rows={page?.rows ?? []}
        columns={columns(href)}
        onOpen={(row) => router.push(href(row))}
        remote={{
          list,
          total: page?.total ?? 0,
          nextCursor: page?.nextCursor ?? null,
          loading: query.isPending,
          file: {
            name: `Payroll ${formatMonth(run.month)}`,
            load: async (part) =>
              (
                await callApi(PayslipsDocument, {
                  at,
                  runId: run.id,
                  view,
                  ...list.variables,
                  ...part,
                })
              ).payslips,
          },
        }}
        toolbar={
          <ListToolbar
            views={run.status === "finished" ? VIEWS : VIEWS.slice(0, 2)}
            view={view}
            onView={(next) => {
              setView(next)
              list.goToStart()
            }}
            search={list.search}
            onSearch={list.setSearch}
            searchLabel="Search payslips"
            placeholder="Name or code"
          />
        }
        empty={<ListEmpty title="No payslips here" hint="Choose another view." />}
        renderCompact={(row) => (
          <Item asChild className="flex-nowrap rounded-none border-0 px-0 py-3">
            <Link href={href(row)}>
              <ItemContent className="min-w-0">
                <ItemTitle>{row.name}</ItemTitle>
                <ItemDescription className="line-clamp-2">
                  {row.warnings[0] ?? row.branch}
                </ItemDescription>
              </ItemContent>
              <span className="font-medium tabular-nums">{formatMoney(row.net)}</span>
            </Link>
          </Item>
        )}
      />
    </section>
  )
}

function columns(href: (row: Row) => string): ListColumn<Row>[] {
  const money = (
    id: "gross" | "deductions" | "net",
    label: string,
    sorts = false
  ): ListColumn<Row> => ({
    id,
    label,
    header: label,
    align: "right",
    type: "money",
    accessorFn: (row) => row[id],
    enableSorting: sorts,
    cell: ({ row }) => formatMoney(row.original[id]),
  })
  return [
    {
      id: "name",
      label: "Name",
      header: "Name",
      accessorFn: (row) => row.name,
      enableHiding: false,
      cell: ({ row }) => (
        <Link
          href={href(row.original)}
          className="font-medium underline-offset-4 hover:underline"
          onClick={(event) => event.stopPropagation()}
        >
          {row.original.name}
        </Link>
      ),
    },
    {
      id: "code",
      label: "Code",
      header: "Code",
      accessorFn: (row) => row.code,
      enableSorting: false,
    },
    {
      id: "branch",
      label: "Branch",
      header: "Branch",
      accessorFn: (row) => row.branch,
      enableSorting: false,
    },
    money("gross", "Earned"),
    money("deductions", "Taken off"),
    money("net", "To pay out", true),
    {
      id: "notes",
      label: "Notes",
      header: "Notes",
      accessorFn: (row) => row.warnings.join(" "),
      enableSorting: false,
      cell: ({ row: { original } }) =>
        original.isPaid ? (
          <Badge variant="secondary" className="bg-primary/10 text-primary">
            Paid
          </Badge>
        ) : (
          <span className="line-clamp-2 max-w-72 text-sm whitespace-normal text-muted-foreground">
            {original.warnings.join(" ")}
          </span>
        ),
    },
  ]
}

/** What the company owes to the government for this month, and the usual last day for it. */
function Government({ run }: { run: PayRun }) {
  const next = addMonths(`${run.month}-01`, 1).slice(0, 7)
  // The tax of March has until the end of April.
  const taxDay = run.month.endsWith("-03") ? `${next}-30` : `${next}-07`
  const rows = [
    { label: "PF, pension and insurance", amount: run.pf, due: `${next}-15` },
    { label: "ESI", amount: run.esi, due: `${next}-15` },
    { label: "Income tax", amount: run.incomeTax, due: taxDay },
    { label: "Professional tax", amount: run.professionalTax, due: null },
  ].filter((row) => row.amount > 0)
  if (rows.length === 0) return null
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">To the government</h2>
      <DividedList>
        {rows.map((row) => (
          <Item key={row.label} className="flex-nowrap px-1 py-3">
            <ItemContent>
              <ItemTitle>{row.label}</ItemTitle>
              <ItemDescription>
                {row.due
                  ? `Usually until ${formatDate(row.due)}`
                  : "The day depends on the state"}
              </ItemDescription>
            </ItemContent>
            <span className="font-medium tabular-nums">{formatMoney(row.amount)}</span>
          </Item>
        ))}
      </DividedList>
      <p className="mt-3 text-sm text-muted-foreground">
        Pay these on the portals, and then write a journal from the payable account to the
        bank.
      </p>
    </section>
  )
}

function Payments({ payments }: { payments: PayRun["payments"] }) {
  if (payments.length === 0) return null
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">Paid out</h2>
      <DividedList>
        {payments.map((payment) => (
          <Item key={payment.id} className="flex-nowrap px-1 py-3">
            <ItemContent>
              <ItemTitle>{formatDate(payment.date)}</ItemTitle>
              <ItemDescription>
                {payment.people} {payment.people === 1 ? "person" : "people"}, from{" "}
                {payment.account}
              </ItemDescription>
            </ItemContent>
            <span className="font-medium tabular-nums">
              {formatMoney(payment.amount)}
            </span>
          </Item>
        ))}
      </DividedList>
    </section>
  )
}
