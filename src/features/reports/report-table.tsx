import Link from "next/link"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { cn } from "@/lib/utils"
import {
  formatCell,
  isNumber,
  type ReportRow,
  type ReportTable as TableShape,
} from "@/shared/reports/report"

/** Draws any report table. Without a base path the rows are plain text, as on paper. */
export function ReportTable({
  table,
  basePath,
}: {
  table: TableShape
  basePath?: string
}) {
  const { columns, rows } = table
  return (
    <Table className="print:text-[10px]">
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          {columns.map((column, index) => (
            <TableHead
              key={index}
              className={cn(
                "print:h-7 print:px-1 print:text-black",
                isNumber(column.type) && "text-right"
              )}
            >
              {column.label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, index) => (
          <TableRow
            key={index}
            className={cn(
              "break-inside-avoid",
              row.kind !== "row" && "hover:bg-transparent",
              row.kind === "total" && "border-t border-t-foreground/40 font-semibold"
            )}
          >
            {row.kind === "heading" ? (
              <TableCell
                colSpan={columns.length}
                className="pt-5 font-semibold print:px-1 print:pt-3 print:pb-1"
              >
                {row.cells[0]}
              </TableCell>
            ) : (
              <Cells table={table} row={row} basePath={basePath} />
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function Cells({
  table,
  row,
  basePath,
}: {
  table: TableShape
  row: ReportRow
  basePath?: string
}) {
  // The first text a person reads is the link, so it also works from the keyboard.
  const linked = table.columns.findIndex(
    (column, index) => column.type === "text" && row.cells[index]
  )
  return table.columns.map((column, index) => {
    const cell = row.cells[index] ?? null
    const text = formatCell(cell, column.type)
    // Zeros step back, so that the eye finds the real amounts.
    const isZero = cell === 0
    return (
      <TableCell
        key={index}
        className={cn(
          "print:px-1 print:py-1",
          column.type === "text" && "whitespace-normal",
          isNumber(column.type) && "text-right tabular-nums",
          isZero && "font-normal text-muted-foreground print:text-black"
        )}
      >
        {row.link && basePath && index === linked ? (
          <Link
            href={`${basePath}${row.link}`}
            className="font-medium underline-offset-4 hover:underline"
          >
            {text}
          </Link>
        ) : (
          text
        )}
      </TableCell>
    )
  })
}
