"use client"

import type { RowData } from "@tanstack/react-table"
import { ExportMenu } from "@/components/common/export-menu"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { RecordListExportDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { MAX_REPORT_ROWS } from "@/shared/reports/catalog"
import type { Cell, Report } from "@/shared/reports/report"
import type { ListColumn } from "./data-table"

export type LoadPage<Row> = (page: {
  first: number
  after: string | null
}) => Promise<{ rows: Row[]; nextCursor?: string | null }>

const PAGE = 100

/** The whole list as it is filtered and sorted on the screen, with the columns that are visible. */
export function ListExport<Row extends RowData>({
  name,
  load,
  columns,
}: {
  name: string
  load: LoadPage<Row>
  columns: ListColumn<Row>[]
}) {
  const { at, branch } = useWorkspace()

  async function collect(format: "CSV" | "PDF"): Promise<Report> {
    await callApi(RecordListExportDocument, { at, list: name, format })
    const rows: Row[] = []
    let after: string | null = null
    do {
      const page: Awaited<ReturnType<LoadPage<Row>>> = await load({ first: PAGE, after })
      rows.push(...page.rows)
      after = page.nextCursor ?? null
    } while (after && rows.length < MAX_REPORT_ROWS)
    return {
      tables: [
        {
          title: name,
          columns: columns.map(({ label, type = "text" }) => ({ label, type })),
          rows: rows.map((row, index) => ({
            kind: "row",
            link: null,
            cells: columns.map((column) => valueOf(column, row, index)),
          })),
        },
      ],
      notes: [],
      shortened: after !== null,
    }
  }

  return <ExportMenu title={name} about={branch?.name ?? "All branches"} load={collect} />
}

function valueOf<Row extends RowData>(
  column: ListColumn<Row>,
  row: Row,
  index: number
): Cell {
  if (column.words) return column.words(row)
  const value = "accessorFn" in column ? column.accessorFn?.(row, index) : null
  return typeof value === "string" || typeof value === "number" ? value : null
}
