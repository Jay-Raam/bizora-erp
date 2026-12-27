import "server-only"
import type { SQL } from "drizzle-orm"
import type { Period } from "@/shared/dates"
import { MAX_REPORT_ROWS, type ReportView } from "@/shared/reports/catalog"
import type {
  Cell,
  ColumnType,
  Report,
  ReportColumn,
  ReportRow,
} from "@/shared/reports/report"
import type { Workspace } from "../access/workspace"

/** What one report function gets. The workspace already holds only the branches it may use. */
export type ReportRequest = {
  period: Period
  view: ReportView
  contactId: string | null
}
export type RunReport = (
  workspace: Workspace,
  request: ReportRequest
) => Promise<Omit<Report, "shortened">>

/**
 * PostgreSQL sends its large whole numbers as text. Turns the named ones into numbers, and stops
 * rather than show a figure that JavaScript cannot hold exactly.
 */
export async function select<Row extends Record<string, unknown>>(
  { tx }: Workspace,
  query: SQL,
  numbers: readonly (keyof Row & string)[]
): Promise<Row[]> {
  const { rows } = await tx.execute<Record<string, unknown>>(query)
  return rows.map((row) => {
    const read = { ...row }
    for (const name of numbers) {
      if (row[name] === null) continue
      const value = Number(row[name])
      if (!Number.isSafeInteger(value))
        throw new Error(`${name} is too large to be exact`)
      read[name] = value
    }
    return read as Row
  })
}

export const column = (label: string, type: ColumnType = "text"): ReportColumn => ({
  label,
  type,
})
export const money = (label: string) => column(label, "money")

export const row = (cells: Cell[], link: string | null = null): ReportRow => ({
  kind: "row",
  cells,
  link,
})
export const heading = (text: string): ReportRow => ({
  kind: "heading",
  cells: [text],
  link: null,
})
export const total = (cells: Cell[]): ReportRow => ({ kind: "total", cells, link: null })

/** Adds up the given columns. The others stay empty, except the first, which says "Total". */
export function totalOf(
  rows: ReportRow[],
  columns: ReportColumn[],
  add: number[]
): ReportRow {
  return total(
    columns.map((_, index) =>
      index === 0
        ? "Total"
        : add.includes(index)
          ? rows.reduce((sum, entry) => sum + Number(entry.cells[index] ?? 0), 0)
          : null
    )
  )
}

/** One table with a total under it, which is what most reports are. */
export function listReport(
  title: string,
  columns: ReportColumn[],
  rows: ReportRow[],
  add: number[],
  notes: string[] = []
) {
  return {
    tables: [
      {
        title,
        columns,
        rows: rows.length > 0 ? [...rows, totalOf(rows, columns, add)] : [],
      },
    ],
    notes,
  }
}

export function shorten({ tables, notes }: Omit<Report, "shortened">): Report {
  let shortened = false
  const kept = tables.map((table) => {
    if (table.rows.length <= MAX_REPORT_ROWS) return table
    shortened = true
    return { ...table, rows: table.rows.slice(0, MAX_REPORT_ROWS) }
  })
  return { tables: kept, notes, shortened }
}
