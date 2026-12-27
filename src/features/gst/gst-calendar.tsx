"use client"

import Link from "next/link"
import { CircleCheckIcon } from "lucide-react"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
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
  GstCalendarDocument,
  SetGstQuarterlyDocument,
  type GstCalendarQuery,
  type GstForm,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import {
  daysBetween,
  endOfMonth,
  formatDate,
  formatDayMonth,
  todayInIndia,
} from "@/shared/dates"
import { FORM_LABELS, matchingPath, returnPath } from "./forms"

type Entry = GstCalendarQuery["gstCalendar"][number]

/** One list for each GSTIN, because returns belong to a GSTIN and not to a branch. */
export function GstCalendar() {
  const { settings, canEverywhere } = useWorkspace()
  const allowed = canEverywhere("gstReturn.view")
  const calendar = useApi(GstCalendarDocument, { at: settings.at }, { enabled: allowed })
  if (!allowed) return <NoAccess what="GST returns" />
  if (calendar.isPending) return <Skeleton className="h-96" />
  if (calendar.isError)
    return <LoadError error={calendar.error} onRetry={() => calendar.refetch()} />
  const entries = calendar.data.gstCalendar
  const gstins = [...new Set(entries.map((entry) => entry.gstin))]

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <PageHeader
        title="GST returns"
        description="Prepared here from your invoices and bills. You file them on the government's portal."
      />
      {gstins.length === 0 && (
        <ListEmpty
          title="No GSTIN yet"
          hint="Add the GSTIN of your branches in Settings, under Organisation."
        />
      )}
      {gstins.map((gstin) => (
        <Registration
          key={gstin}
          gstin={gstin}
          entries={entries.filter((entry) => entry.gstin === gstin)}
        />
      ))}
    </div>
  )
}

function Registration({ gstin, entries }: { gstin: string; entries: Entry[] }) {
  const { basePath, settings, canEverywhere } = useWorkspace()
  const change = useChange(SetGstQuarterlyDocument, "Saved")
  const quarterly = entries[0]?.quarterly ?? false
  const months = [...new Set(entries.map((entry) => entry.month))]
  const find = (month: string, form: GstForm) =>
    entries.find((entry) => entry.month === month && entry.form === form)!
  return (
    <section>
      <h2 className="text-lg font-semibold tracking-tight">{gstin}</h2>
      <p className="mb-2 text-sm text-muted-foreground">{entries[0].branches}</p>
      {canEverywhere("gstReturn.edit") && (
        <Field orientation="horizontal" className="mb-3">
          <Switch
            id={`quarterly-${gstin}`}
            checked={quarterly}
            disabled={change.isPending}
            onCheckedChange={(checked) =>
              change.mutate({ at: settings.at, gstin, quarterly: checked })
            }
          />
          <FieldLabel htmlFor={`quarterly-${gstin}`}>Files every quarter</FieldLabel>
        </Field>
      )}
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Month</TableHead>
            <TableHead>GSTR-1</TableHead>
            <TableHead>GSTR-3B</TableHead>
            <TableHead className="hidden text-right sm:table-cell">Purchases</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {months.map((month) => (
            <TableRow key={month} className="hover:bg-transparent">
              <TableCell className="align-top font-medium">
                {find(month, "GSTR1").label}
              </TableCell>
              {(["GSTR1", "GSTR3B"] as const).map((form) => (
                <TableCell key={form} className="align-top whitespace-normal">
                  <Link
                    href={`${basePath}${returnPath(gstin, form, month)}`}
                    className="font-medium underline-offset-4 hover:underline"
                    aria-label={`${FORM_LABELS[form]} of ${find(month, form).label}`}
                  >
                    <State entry={find(month, form)} />
                  </Link>
                </TableCell>
              ))}
              <TableCell className="hidden text-right align-top sm:table-cell">
                <Button variant="ghost" size="sm" asChild>
                  <Link href={`${basePath}${matchingPath(gstin, month)}`}>
                    Compare with GSTR-2B
                  </Link>
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  )
}

function State({ entry }: { entry: Entry }) {
  const today = todayInIndia()
  if (entry.filed)
    return (
      <span className="flex items-center gap-1.5 text-primary">
        <CircleCheckIcon className="size-4" aria-hidden /> Filed{" "}
        {formatDayMonth(entry.filed.on)}
      </span>
    )
  if (today <= endOfMonth(`${entry.month}-01`)) return <span>Still running</span>
  const days = daysBetween(entry.dueOn, today)
  if (days > 0)
    return (
      <span className="text-due">
        {days} {days === 1 ? "day" : "days"} late
      </span>
    )
  return <span>Due {formatDate(entry.dueOn)}</span>
}
