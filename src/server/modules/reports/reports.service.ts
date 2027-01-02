import "server-only"
import { formatDate } from "@/shared/dates"
import { REPORTS, reportEntry, type ReportId } from "@/shared/reports/catalog"
import type { Report } from "@/shared/reports/report"
import { AppError, notAllowed } from "../../errors"
import { narrowTo, type Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"
import { shorten, type ReportRequest, type RunReport } from "./figures"
import { bankMatching } from "./bank"
import * as finance from "./finance"
import * as payroll from "./payroll"
import * as people from "./people"
import * as stock from "./stock"
import * as trade from "./trade"

const RUN: Record<ReportId, RunReport> = {
  profitAndLoss: finance.profitAndLoss,
  balanceSheet: finance.balanceSheet,
  cashFlow: finance.cashFlow,
  generalLedger: finance.generalLedger,
  dayBook: finance.dayBook,
  budget: finance.budget,
  bankMatching,
  salesByCustomer: trade.salesByCustomer,
  salesByItem: trade.salesByItem,
  salesByPerson: trade.salesByPerson,
  receivablesAgeing: trade.receivablesAgeing,
  customerStatement: trade.customerStatement,
  customerTds: trade.customerTds,
  purchasesByVendor: trade.purchasesByVendor,
  purchasesByItem: trade.purchasesByItem,
  payablesAgeing: trade.payablesAgeing,
  vendorStatement: trade.vendorStatement,
  openOrders: trade.openOrders,
  openSalesOrders: trade.openSalesOrders,
  stockSummary: stock.stockSummary,
  reorder: stock.reorder,
  slowMoving: stock.slowMoving,
  headcount: people.headcount,
  joinersAndLeavers: people.joinersAndLeavers,
  attendanceSummary: people.attendanceSummary,
  leaveBalances: people.leaveBalances,
  payrollRegister: payroll.payrollRegister,
  payrollCost: payroll.payrollCost,
  pfReport: payroll.pfReport,
  esiReport: payroll.esiReport,
  professionalTaxReport: payroll.professionalTaxReport,
  salaryTaxReport: payroll.salaryTaxReport,
  salaryYearReport: payroll.salaryYearReport,
}

export const EXPORT_FORMATS = ["CSV", "PDF", "JSON"] as const
export type ExportFormat = (typeof EXPORT_FORMATS)[number]

/** Runs one report for the branches where the person holds exactly its right. */
export async function runReport(
  workspace: Workspace,
  id: ReportId,
  request: ReportRequest
): Promise<Report> {
  const { from, to } = request.period
  if (from > to)
    throw new AppError("INVALID", "The first day must not be after the last.", "from")
  const narrowed = await narrowTo(workspace, reportEntry(id).right)
  return shorten(await RUN[id](narrowed, request))
}

/** The same report for a file. Taking data out is a right of its own, and stays in history. */
export async function exportReport(
  workspace: Workspace,
  id: ReportId,
  request: ReportRequest,
  format: ExportFormat
): Promise<Report> {
  // Before the report, which narrows what this transaction can see.
  const narrowed = await narrowTo(workspace, "export.view")
  const { from, to } = request.period
  await recordExport(narrowed, REPORTS[id].label, format, [
    { field: "Days", before: null, after: `${formatDate(from)} to ${formatDate(to)}` },
  ])
  return runReport(narrowed, id, request)
}

/** Also called when someone exports a list such as the invoices. */
export async function recordExport(
  workspace: Workspace,
  what: string,
  format: ExportFormat,
  changes: { field: string; before: null; after: string }[] = []
) {
  const { access, scope } = workspace
  if (scope !== "all" && scope.length === 0) throw notAllowed()
  await recordHistory(workspace, {
    action: "data.exported",
    entityType: "export",
    entityId: access.organisation.id,
    label: `${what}, ${format}`,
    branchId: scope !== "all" && scope.length === 1 ? scope[0] : null,
    changes,
  })
}
