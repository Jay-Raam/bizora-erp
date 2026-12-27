import "server-only"
import { and, between, eq } from "drizzle-orm"
import { toCsv } from "@/shared/csv"
import { addMonths, formatMonth } from "@/shared/dates"
import { payProfiles, payslips } from "../../db/schema"
import type { Workspace } from "../access/workspace"
import { recordExport } from "../reports/reports.service"
import { readPan } from "./salaries.service"

/**
 * What was paid and what tax was taken off, month by month, for one quarter of a financial year.
 * It holds the figures for the quarterly TDS statement. Challan details are added where the
 * statement is prepared.
 */
export async function tdsFile(
  workspace: Workspace,
  /** The year in which the financial year began. */
  year: number,
  quarter: number
): Promise<string> {
  const { tx, access } = workspace
  const first = addMonths(`${year}-04-01`, (quarter - 1) * 3)
  const from = first.slice(0, 7)
  const to = addMonths(first, 2).slice(0, 7)
  const rows = await tx
    .select({ slip: payslips, pan: payProfiles.pan })
    .from(payslips)
    .leftJoin(payProfiles, eq(payProfiles.employeeId, payslips.employeeId))
    .where(
      and(
        eq(payslips.orgId, access.organisation.id),
        eq(payslips.finished, true),
        between(payslips.month, from, to)
      )
    )
    .orderBy(payslips.month, payslips.name, payslips.id)
  await recordExport(
    workspace,
    `TDS statement, ${formatMonth(from)} to ${formatMonth(to)}`,
    "CSV"
  )
  return toCsv(
    ["Month", "Employee code", "Name", "PAN", "Amount paid", "Tax deducted"],
    rows.map(({ slip, pan }) => [
      formatMonth(slip.month),
      slip.code,
      slip.name,
      pan ? readPan(slip.employeeId, pan) : "PANNOTAVBL",
      (slip.taxable / 100).toFixed(2),
      (slip.incomeTax / 100).toFixed(2),
    ])
  )
}
