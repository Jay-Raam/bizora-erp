"use client"

import Link from "next/link"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { DividedList } from "@/components/common/divided-list"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  PayrollDocument,
  StartPayRunDocument,
  type PayrollQuery,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { formatMonth } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { BonusDialog } from "./bonus-dialog"
import { TdsDialog } from "./tds-dialog"
import { RunStatusBadge } from "./run-status"

type Payroll = PayrollQuery["payroll"]

export function PayrollScreen() {
  const { settings, canEverywhere } = useWorkspace()
  const allowed = canEverywhere("payroll.edit")
  const query = useApi(PayrollDocument, { at: settings.at }, { enabled: allowed })
  if (!allowed) return <NoAccess what="payroll" />
  if (query.isPending) return <Skeleton className="h-80 max-w-3xl" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const { payroll } = query.data
  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageHeader title="Payroll" description="For every branch, one month at a time">
        <BonusDialog />
        <TdsDialog />
      </PageHeader>
      <NextMonth payroll={payroll} />
      <Runs runs={payroll.runs} />
    </div>
  )
}

/** The one thing to do next, or what has to be done before it. */
function NextMonth({ payroll }: { payroll: Payroll }) {
  const { settings, basePath, canEverywhere } = useWorkspace()
  const { goTo, isLeaving } = useGoTo()
  const refresh = useRefresh()
  const { readyMonth, wantedMonth, isSetUp, runs } = payroll
  const start = useMutation({
    mutationFn: (month: string) =>
      callApi(StartPayRunDocument, { at: settings.at, month }),
    onSuccess: async ({ startPayRun: id }) => {
      goTo(`${basePath}/people/payroll/${id}`)
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  const open = runs.find((run) => run.status === "draft" || run.status === "approval")

  if (!isSetUp)
    return (
      <Step
        title="Fill in the payroll settings first"
        text="PF, ESI, income tax and professional tax are off until you say which ones the company has."
      >
        {canEverywhere("paySetup.edit") && (
          <Button asChild>
            <Link href={`${basePath}/settings/payroll`}>Open settings</Link>
          </Button>
        )}
      </Step>
    )
  if (open)
    return (
      <Step
        title={`${formatMonth(open.month)} is not finished`}
        text={`${open.people} people, ${formatMoney(open.net)} to pay out`}
      >
        <Button asChild>
          <Link href={`${basePath}/people/payroll/${open.id}`}>Go on</Link>
        </Button>
      </Step>
    )
  if (!readyMonth)
    return (
      <Step
        title={`The attendance of ${formatMonth(wantedMonth)} is still open`}
        text="Pay depends on it, so close the month there first."
      >
        <Button variant="outline" asChild>
          <Link href={`${basePath}/people/attendance`}>Open attendance</Link>
        </Button>
      </Step>
    )
  return (
    <Step
      title={`${formatMonth(readyMonth)} is ready`}
      text="Calculating changes nothing in the books. You look at every payslip first."
    >
      <SubmitButton
        type="button"
        size="default"
        pending={start.isPending || isLeaving}
        onClick={() => start.mutate(readyMonth)}
      >
        Calculate payroll
      </SubmitButton>
    </Step>
  )
}

function Step({
  title,
  text,
  children,
}: {
  title: string
  text: string
  children: React.ReactNode
}) {
  return (
    <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-muted p-5">
      <div className="max-w-md">
        <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{text}</p>
      </div>
      {children}
    </section>
  )
}

function Runs({ runs }: { runs: Payroll["runs"] }) {
  const { basePath } = useWorkspace()
  if (runs.length === 0) return null
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">Months</h2>
      <DividedList>
        {runs.map((run) => (
          <Item key={run.id} asChild className="px-1 py-3">
            <Link href={`${basePath}/people/payroll/${run.id}`}>
              <ItemContent>
                <ItemTitle>
                  {formatMonth(run.month)} <RunStatusBadge status={run.status} />
                </ItemTitle>
                <ItemDescription>
                  {run.people} {run.people === 1 ? "person" : "people"}, costs{" "}
                  {formatMoney(run.cost)}
                </ItemDescription>
              </ItemContent>
              <span className="font-medium tabular-nums">{formatMoney(run.net)}</span>
            </Link>
          </Item>
        ))}
      </DividedList>
    </section>
  )
}
