import "server-only"
import {
  COLUMN_TYPES,
  ROW_KINDS,
  type ReportColumn as ColumnShape,
  type ReportRow as RowShape,
  type ReportTable as TableShape,
} from "@/shared/reports/report"
import { builder } from "../../graphql/builder"

/** The API types of a report table. Reports and GST returns both use them. */

const ColumnType = builder.enumType("ReportColumnType", { values: COLUMN_TYPES })
const RowKind = builder.enumType("ReportRowKind", { values: ROW_KINDS })

const ReportColumn = builder.objectRef<ColumnShape>("ReportColumn").implement({
  fields: (t) => ({
    label: t.exposeString("label"),
    type: t.expose("type", { type: ColumnType }),
  }),
})
const ReportRow = builder.objectRef<RowShape>("ReportRow").implement({
  fields: (t) => ({
    kind: t.expose("kind", { type: RowKind }),
    cells: t.field({
      type: ["Cell"],
      nullable: { list: false, items: true },
      resolve: (row) => row.cells,
    }),
    link: t.exposeString("link", { nullable: true }),
  }),
})
export const ReportTable = builder.objectRef<TableShape>("ReportTable").implement({
  fields: (t) => ({
    title: t.exposeString("title"),
    columns: t.expose("columns", { type: [ReportColumn] }),
    rows: t.expose("rows", { type: [ReportRow] }),
  }),
})
