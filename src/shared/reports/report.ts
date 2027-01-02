import { toCsv } from "../csv"
import { formatDate, type IsoDate } from "../dates"
import { formatRate } from "../gst"
import { formatMoney, formatQuantity } from "../money"

/**
 * The one shape of every report. The screen, the print page and the CSV file each know how to
 * show it, so a new report needs only its figures.
 */
export type ReportTable = {
  title: string
  columns: ReportColumn[]
  rows: ReportRow[]
}

export const COLUMN_TYPES = [
  "text",
  "date",
  "money",
  "quantity",
  "count",
  "percent",
] as const
export type ColumnType = (typeof COLUMN_TYPES)[number]
export type ReportColumn = { label: string; type: ColumnType }

/** Exact values: money in paise, quantities in thousandths, percentages in hundredths. */
export type Cell = string | number | null

export const ROW_KINDS = ["row", "heading", "total"] as const
export type ReportRow = {
  kind: (typeof ROW_KINDS)[number]
  cells: Cell[]
  /** The page with the entries behind this row, without the organisation and branch. */
  link: string | null
}

export type Report = {
  tables: ReportTable[]
  /** What a reader has to know to trust the figures. */
  notes: string[]
  /** True when there were more rows than a report shows. */
  shortened: boolean
}

export const isNumber = (type: ColumnType) => type !== "text" && type !== "date"

export function formatCell(cell: Cell, type: ColumnType): string {
  if (cell === null) return ""
  if (typeof cell === "string")
    // The last line of a list says "Total", also where its first column is a date.
    return type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(cell)
      ? formatDate(cell as IsoDate)
      : cell
  if (type === "money") return formatMoney(cell)
  if (type === "quantity") return formatQuantity(cell)
  if (type === "percent") return formatRate(cell)
  return String(cell)
}

/** Plain numbers for a spreadsheet: rupees and units, with no signs or commas. */
function toSpreadsheet(cell: Cell, type: ColumnType): string | number {
  if (cell === null) return ""
  if (typeof cell === "string") return cell
  if (type === "money" || type === "percent") return cell / 100
  if (type === "quantity") return cell / 1000
  return cell
}

/** All tables in one file, each under its own title. */
export function reportToCsv(tables: ReportTable[]): string {
  return tables
    .map((table) => {
      const csv = toCsv(
        table.columns.map((column) => column.label),
        table.rows.map((row) =>
          table.columns.map((column, index) =>
            toSpreadsheet(row.cells[index] ?? null, column.type)
          )
        )
      )
      return tables.length > 1 ? `${toCsv([table.title], [])}\r\n${csv}` : csv
    })
    .join("\r\n\r\n")
}
