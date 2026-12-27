"use client"

import { useState } from "react"
import Link from "next/link"
import { useMutation } from "@tanstack/react-query"
import {
  CircleAlertIcon,
  CircleCheckIcon,
  FileJsonIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { toast } from "sonner"
import { BackLink } from "@/components/common/back-link"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { ViewTab } from "@/components/common/view-tab"
import { Tabs, TabsList } from "@/components/ui/tabs"
import { ExportMenu } from "@/components/common/export-menu"
import { ReportBody } from "@/features/reports/report-body"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  Gstr1FileDocument,
  GstReturnDocument,
  RecordListExportDocument,
  type GstReturnQuery,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { download, fileName } from "@/lib/download"
import { useApi } from "@/lib/use-api"
import { daysBetween, formatDate, formatMonth, todayInIndia } from "@/shared/dates"
import { NO_TAX, type TaxAmounts } from "@/shared/gst-returns/set-off"
import { CreditFields } from "./credit-fields"
import { FiledDialog, UndoDialog } from "./filing-dialogs"
import { FORM_LABELS, FORMS } from "./forms"
import { PlaceFields } from "./place-fields"
import { useReturnPlace } from "./use-return-place"

type Return = GstReturnQuery["gstReturn"]

export function GstReturn() {
  const { settings, basePath, canEverywhere } = useWorkspace()
  const { at } = settings
  const place = useReturnPlace()
  const { gstin, form, month } = place
  // Typed once, for the first return made here. Later ones know what the one before left.
  const [opening, setOpening] = useState<TaxAmounts>(NO_TAX)
  const allowed = canEverywhere("gstReturn.view")
  const query = useApi(
    GstReturnDocument,
    { at, gstin: gstin ?? "", form, month, opening },
    { enabled: allowed && gstin !== undefined }
  )
  if (!allowed) return <NoAccess what="GST returns" />
  if (!gstin)
    return (
      <ListEmpty
        title="No GSTIN yet"
        hint="Add the GSTIN of your branches in Settings, under Organisation."
      />
    )
  const view = query.data?.gstReturn
  const title = `${FORM_LABELS[form]} of ${query.data?.gstReturn.label ?? formatMonth(month)}`

  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <div>
        <BackLink href={`${basePath}/gst`}>GST returns</BackLink>
        <PageHeader title={title} description={`${gstin}. ${FORMS[form]}.`}>
          {view && (
            <ExportMenu
              title={title}
              about={gstin}
              load={async (format) => {
                await callApi(RecordListExportDocument, { at, list: title, format })
                const fresh = await callApi(GstReturnDocument, {
                  at,
                  gstin,
                  form,
                  month,
                  opening,
                })
                return fresh.gstReturn
              }}
            />
          )}
        </PageHeader>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Tabs
          value={form}
          onValueChange={(next) => place.setChosen({ form: next as typeof form })}
        >
          <TabsList>
            <ViewTab value="GSTR1">GSTR-1</ViewTab>
            <ViewTab value="GSTR3B">GSTR-3B</ViewTab>
          </TabsList>
        </Tabs>
        <PlaceFields place={place} />
      </div>
      {query.isPending && <Skeleton className="h-96" />}
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      {view && (
        <>
          <FilingState view={view} gstin={gstin} opening={opening} />
          {form === "GSTR3B" && !view.openingKnown && !view.filed && (
            <CreditFields
              key={`${gstin} ${month}`}
              month={month}
              opening={opening}
              onChange={setOpening}
            />
          )}
          <ReportBody report={view} />
        </>
      )}
    </div>
  )
}

/** Filed, ready, or what still has to be put right. */
function FilingState({
  view,
  gstin,
  opening,
}: {
  view: Return
  gstin: string
  opening: TaxAmounts
}) {
  const { basePath, canEverywhere } = useWorkspace()
  const [open, setOpen] = useState<"file" | "undo" | null>(null)
  const mayFile = canEverywhere("gstReturn.edit")
  const daysLate = daysBetween(view.dueOn, todayInIndia())
  const errors = view.checks.filter((check) => check.level === "error")

  return (
    <section className="flex flex-col gap-4 rounded-xl bg-muted p-5">
      {view.filed ? (
        <p className="flex items-center gap-2 font-medium">
          <CircleCheckIcon className="size-5 text-primary" aria-hidden />
          Filed on {formatDate(view.filed.on)}, number {view.filed.reference}. The month
          is locked.
        </p>
      ) : (
        <div>
          <p className="font-medium">
            {errors.length > 0
              ? "Not ready to file yet"
              : daysLate > 0
                ? `Ready, but ${daysLate} ${daysLate === 1 ? "day" : "days"} late. It was due on ${formatDate(view.dueOn)}.`
                : `Ready. Due on ${formatDate(view.dueOn)}.`}
          </p>
          {view.checks.length > 0 && (
            <ul className="mt-3 flex flex-col gap-2 text-sm">
              {view.checks.map((check) => (
                <li key={check.text} className="flex gap-2">
                  {check.level === "error" ? (
                    <CircleAlertIcon
                      className="mt-0.5 size-4 shrink-0 text-destructive"
                      aria-label="Has to be put right"
                    />
                  ) : (
                    <TriangleAlertIcon
                      className="mt-0.5 size-4 shrink-0 text-due"
                      aria-label="Please check"
                    />
                  )}
                  <span>
                    {check.text}{" "}
                    {check.link && (
                      <Link
                        href={`${basePath}${check.link}`}
                        className="font-medium underline underline-offset-4"
                      >
                        Open
                      </Link>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {view.form === "GSTR1" && <PortalFile gstin={gstin} month={view.month} />}
        {mayFile && !view.filed && errors.length === 0 && (
          <Button onClick={() => setOpen("file")}>Mark as filed</Button>
        )}
        {mayFile && view.filed?.canUndo && (
          <Button
            variant="outline"
            className="bg-background"
            onClick={() => setOpen("undo")}
          >
            Not filed after all
          </Button>
        )}
      </div>
      {open === "file" && (
        <FiledDialog
          view={view}
          gstin={gstin}
          opening={opening}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "undo" && view.filed && (
        <UndoDialog id={view.filed.id} onClose={() => setOpen(null)} />
      )}
    </section>
  )
}

function PortalFile({ gstin, month }: { gstin: string; month: string }) {
  const { at } = useWorkspace().settings
  const take = useMutation({
    mutationFn: () => callApi(Gstr1FileDocument, { at, gstin, month }),
    onSuccess: ({ gstr1File }) => {
      download(`${fileName("gstr1", gstin, month)}.json`, gstr1File, "application/json")
      toast.success(
        "File saved. Open it in the government's offline tool first, to check it."
      )
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  return (
    <Button
      variant="outline"
      className="bg-background"
      disabled={take.isPending}
      onClick={() => take.mutate()}
    >
      <FileJsonIcon /> File for the portal
    </Button>
  )
}
