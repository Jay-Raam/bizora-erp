/**
 * Spreadsheets run cells that start with these characters as formulas.
 * A leading apostrophe makes them plain text.
 */
const FORMULA_START = /^[=+\-@\t\r]/

function toCell(value: string | number): string {
  if (typeof value === "number") return String(value)
  const safe = FORMULA_START.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

export function toCsv(headings: string[], rows: (string | number)[][]): string {
  return [headings, ...rows].map((row) => row.map(toCell).join(",")).join("\r\n")
}

/**
 * Reads a CSV file into trimmed cells. Quotes, doubled quotes and line breaks inside quotes work as
 * in a spreadsheet. Empty lines are left out.
 */
export function readCsv(content: string, separator: string): string[][] {
  const text = content.replace(/^\uFEFF/, "")
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let isQuoted = false
  const endCell = () => {
    row.push(cell.trim())
    cell = ""
  }
  const endRow = () => {
    endCell()
    if (row.some((entry) => entry !== "")) rows.push(row)
    row = []
  }
  for (let index = 0; index < text.length; index++) {
    const mark = text[index]
    if (isQuoted) {
      if (mark !== '"') cell += mark
      else if (text[index + 1] === '"') cell += text[++index]
      else isQuoted = false
    } else if (mark === '"' && cell.trim() === "") {
      cell = ""
      isQuoted = true
    } else if (mark === separator) endCell()
    else if (mark === "\n") endRow()
    else cell += mark
  }
  endRow()
  return rows
}
