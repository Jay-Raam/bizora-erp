import { readCsv } from "@/shared/csv"

const LARGEST_FILE = 5_000_000

/** Reads an Excel or CSV file in the browser into cells of text. Empty lines are left out. */
export async function readTable(file: File): Promise<string[][]> {
  if (file.size > LARGEST_FILE)
    throw new Error("This file is too large. Split it into smaller files.")
  if (/\.xlsx$/i.test(file.name)) {
    // Fetched only when an Excel file is chosen.
    const { readSheet } = await import("read-excel-file/browser")
    const rows = await readSheet(file)
    return rows
      .map((cells) => cells.map(textOf))
      .filter((cells) => cells.some((cell) => cell !== ""))
  }
  if (!/\.(csv|txt)$/i.test(file.name))
    throw new Error("Choose an Excel (.xlsx) or CSV file.")
  const content = await file.text()
  const [first = ""] = content.split("\n", 1)
  // Some spreadsheets separate with a semicolon or a tab.
  const separator = [",", ";", "\t"].reduce((best, mark) =>
    first.split(mark).length > first.split(best).length ? mark : best
  )
  return readCsv(content, separator)
}

function textOf(cell: unknown): string {
  if (cell === null || cell === undefined) return ""
  // A spreadsheet holds 0.1 + 0.2 as a number with a long tail.
  if (typeof cell === "number") return String(Math.round(cell * 1000) / 1000)
  if (cell instanceof Date) return cell.toISOString().slice(0, 10)
  return String(cell).trim()
}
