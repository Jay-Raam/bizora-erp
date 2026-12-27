import { TriangleAlertIcon } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { ListEmpty } from "@/components/common/list-empty"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { MAX_REPORT_ROWS } from "@/shared/reports/catalog"
import type { Report } from "@/shared/reports/report"
import { ReportTable } from "./report-table"

/** The tables of a report or GST return, with everything a reader has to know. */
export function ReportBody({
  report,
  isAlwaysNow = false,
}: {
  report: Report
  /** There are no days to choose above it. */
  isAlwaysNow?: boolean
}) {
  const { basePath } = useWorkspace()
  const { tables, notes, shortened } = report
  const isEmpty = tables.every((table) => table.rows.length === 0)
  if (isEmpty)
    return (
      <ListEmpty
        title="Nothing to show"
        hint={
          isAlwaysNow
            ? "There is nothing like this at the moment."
            : "Choose other days or another branch."
        }
      />
    )
  return (
    <div className="flex flex-col gap-8">
      {shortened && <Shortened />}
      {tables.map((table) => (
        <section key={table.title}>
          {tables.length > 1 && (
            <h2 className="mb-2 text-lg font-semibold tracking-tight">{table.title}</h2>
          )}
          <ReportTable table={table} basePath={basePath} />
        </section>
      ))}
      {notes.map((note) => (
        <p key={note} className="max-w-prose text-sm text-muted-foreground">
          {note}
        </p>
      ))}
    </div>
  )
}

function Shortened() {
  return (
    <Alert>
      <TriangleAlertIcon className="text-due" />
      <AlertTitle>
        Only the first {MAX_REPORT_ROWS.toLocaleString("en-IN")} rows
      </AlertTitle>
      <AlertDescription>
        There is more than fits in one report. Choose fewer days or one branch.
      </AlertDescription>
    </Alert>
  )
}
