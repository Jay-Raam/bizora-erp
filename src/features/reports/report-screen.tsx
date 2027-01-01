"use client"

import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { BackLink } from "@/components/common/back-link"
import { DayField } from "@/components/common/day-field"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { ContactSelect } from "@/features/contacts/contact-select"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ContactDocument,
  ExportReportDocument,
  ReportDocument,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { formatDate, todayInIndia } from "@/shared/dates"
import { PERMISSIONS } from "@/shared/permissions"
import {
  REPORT_VIEWS,
  reportEntry,
  type ReportId,
  type ReportView,
} from "@/shared/reports/catalog"
import { PARTY } from "@/shared/trade/document-kinds"
import { ExportMenu } from "@/components/common/export-menu"
import { defaultPeriod, PeriodField } from "./period-field"
import { ReportBody } from "./report-body"
import { SendStatement } from "./send-statement"

const isDay = (text: string) => /^20\d\d-\d\d-\d\d$/.test(text)

export function ReportScreen({ id }: { id: ReportId }) {
  const { at, basePath, branch, branches, can } = useWorkspace()
  const entry = reportEntry(id)
  // In the address, so a report can be shared, bookmarked and found again with Back.
  const [chosen, setChosen] = useQueryStates({
    from: parseAsString,
    to: parseAsString,
    view: parseAsStringLiteral(REPORT_VIEWS).withDefault("one"),
    contact: parseAsString,
  })
  const today = todayInIndia()
  const usual = defaultPeriod(entry.usual)
  const typed = {
    from: chosen.from && isDay(chosen.from) ? chosen.from : usual.from,
    to: chosen.to && isDay(chosen.to) ? chosen.to : usual.to,
  }
  const day = chosen.to && isDay(chosen.to) ? chosen.to : today
  const period = {
    period: typed,
    day: { from: day, to: day },
    now: { from: today, to: today },
  }[entry.needs]
  const request = { id, ...period, view: chosen.view, contactId: chosen.contact }
  const allowed = can(entry.right)
  const isReady = !entry.contact || chosen.contact !== null
  const report = useApi(ReportDocument, { at, request }, { enabled: allowed && isReady })
  if (!allowed) return <NoAccess what="this report" />

  // Some reports are only about the whole organisation, whichever branch is open.
  const place = PERMISSIONS[entry.right].wholeOrganisation
    ? "All branches"
    : branch
      ? branch.name
      : branches.length === 1
        ? branches[0].name
        : "All branches"
  const days = {
    period: `${formatDate(period.from)} to ${formatDate(period.to)}`,
    day: `On ${formatDate(period.to)}`,
    now: `On ${formatDate(today)}`,
  }[entry.needs]

  return (
    <div className="flex flex-col gap-6">
      <div>
        <BackLink href={`${basePath}/reports`}>Reports</BackLink>
        <PageHeader title={entry.label} description={place}>
          {id === "customerStatement" && chosen.contact && can("export.view") && (
            <SendStatement contactId={chosen.contact} period={typed} />
          )}
          {isReady && (
            <ExportMenu
              title={entry.label}
              about={`${days}, ${place}`}
              load={async (format) =>
                (await callApi(ExportReportDocument, { at, request, format }))
                  .exportReport
              }
            />
          )}
        </PageHeader>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {entry.contact && (
          <StatementContact
            side={entry.contact}
            id={chosen.contact}
            onChange={(contact) => void setChosen({ contact })}
          />
        )}
        {entry.needs === "period" && (
          <PeriodField period={typed} onChange={(next) => void setChosen(next)} />
        )}
        {entry.needs === "day" && (
          <DayField
            id="on"
            label="On"
            value={day}
            onChange={(to) => void setChosen({ to })}
          />
        )}
        {entry.compares && (
          <ViewField
            view={chosen.view}
            isDay={entry.needs === "day"}
            canSplit={!branch && branches.length > 1}
            onChange={(view) => void setChosen({ view })}
          />
        )}
      </div>
      {!isReady ? (
        <ListEmpty
          title={`Choose a ${PARTY[entry.contact!].one.toLowerCase()}`}
          hint="The statement shows everything between you, with the balance after each line."
        />
      ) : report.isPending ? (
        <Skeleton className="h-96" />
      ) : report.isError ? (
        <LoadError error={report.error} onRetry={() => report.refetch()} />
      ) : (
        <ReportBody report={report.data.report} isAlwaysNow={entry.needs === "now"} />
      )}
    </div>
  )
}

function StatementContact({
  side,
  id,
  onChange,
}: {
  side: "sales" | "purchases"
  id: string | null
  onChange: (id: string | null) => void
}) {
  const { at } = useWorkspace().settings
  // The address holds only the id. The name comes from the API.
  const contact = useApi(ContactDocument, { at, id: id ?? "" }, { enabled: id !== null })
  const known = id ? contact.data?.contact : undefined
  return (
    <Field className="w-full sm:w-72">
      <FieldLabel htmlFor="contact">{PARTY[side].one}</FieldLabel>
      <ContactSelect
        key={known?.id ?? "none"}
        id="contact"
        side={side}
        value={known ? { id: known.id, name: known.name } : null}
        onChange={(picked) => picked && onChange(picked.id)}
        invalid={false}
      />
    </Field>
  )
}

function ViewField({
  view,
  isDay,
  canSplit,
  onChange,
}: {
  view: ReportView
  isDay: boolean
  canSplit: boolean
  onChange: (view: ReportView) => void
}) {
  const options: { value: ReportView; label: string }[] = [
    { value: "one", label: "Nothing" },
    ...(canSplit ? [{ value: "branches" as const, label: "Branches side by side" }] : []),
    { value: "previous", label: isDay ? "One month before" : "The period before" },
    { value: "lastYear", label: "Last year" },
  ]
  return (
    <Field className="w-52">
      <FieldLabel htmlFor="view">Compare with</FieldLabel>
      <Select
        value={options.some((option) => option.value === view) ? view : "one"}
        onValueChange={(value) => onChange(value as ReportView)}
      >
        <SelectTrigger id="view" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}
