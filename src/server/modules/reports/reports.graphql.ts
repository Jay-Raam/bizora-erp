import "server-only"
import { z } from "zod"
import { ALL_REPORTS, reportEntry, REPORT_VIEWS } from "@/shared/reports/catalog"
import type { Report as ReportShape } from "@/shared/reports/report"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { ReportTable } from "./report-types"
import * as service from "./reports.service"

const ReportId = builder.enumType("ReportId", { values: ALL_REPORTS })
const ReportView = builder.enumType("ReportView", { values: REPORT_VIEWS })
const ExportFormat = builder.enumType("ExportFormat", { values: service.EXPORT_FORMATS })

const Report = builder.objectRef<ReportShape>("Report").implement({
  fields: (t) => ({
    tables: t.expose("tables", { type: [ReportTable] }),
    notes: t.exposeStringList("notes"),
    shortened: t.exposeBoolean("shortened"),
  }),
})

const ReportInput = builder.inputType("ReportInput", {
  fields: (t) => ({
    id: t.field({ type: ReportId, required: true }),
    from: t.field({ type: "Day", required: true }),
    to: t.field({ type: "Day", required: true }),
    view: t.field({ type: ReportView, required: true }),
    contactId: t.id({ description: "For a statement of one customer or vendor." }),
  }),
})

const toRequest = ({ from, to, view, contactId }: typeof ReportInput.$inferInput) => ({
  period: { from, to },
  view,
  contactId: contactId ? check(z.uuid(), contactId) : null,
})

// The service then narrows the person to the right of the one report.
const mayRead = allow([...new Set(ALL_REPORTS.map((id) => reportEntry(id).right))], {
  heavy: true,
})

builder.queryField("report", (t) =>
  t.field({
    type: Report,
    extensions: mayRead,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      request: t.arg({ type: ReportInput, required: true }),
    },
    resolve: (_, { request }, context) =>
      service.runReport(inside(context), request.id, toRequest(request)),
  })
)

builder.mutationFields((t) => ({
  exportReport: t.field({
    type: Report,
    description: "The same report for a file. It is written into the history.",
    extensions: allow("export.view", { heavy: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      request: t.arg({ type: ReportInput, required: true }),
      format: t.arg({ type: ExportFormat, required: true }),
    },
    resolve: (_, { request, format }, context) =>
      service.exportReport(inside(context), request.id, toRequest(request), format),
  }),
  recordListExport: t.boolean({
    description: "Writes into the history that a list is taken out as a file.",
    extensions: allow("export.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      list: t.arg.string({ required: true }),
      format: t.arg({ type: ExportFormat, required: true }),
    },
    resolve: async (_, { list, format }, context) => {
      const what = check(z.string().trim().min(2).max(60), list)
      await service.recordExport(inside(context), what, format)
      return true
    },
  }),
}))
