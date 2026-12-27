import { readCsv } from "../csv"
import { formatDate, readDay } from "../dates"
import { formatMoney, parseRupees, type Paise } from "../money"
import type { BankLineValues } from "./bank.schema"

/** Banks name their columns differently, so the usual names are all understood. */
const NAMES = {
  date: ["transactiondate", "txndate", "trandate", "postingdate", "postdate", "date"],
  valueDate: ["valuedate", "valuedt"],
  description: [
    "narration",
    "description",
    "particulars",
    "transactionremarks",
    "remarks",
    "transactiondetails",
    "transactiondescription",
    "details",
  ],
  reference: [
    "chqrefno",
    "chqrefnumber",
    "refnochequeno",
    "chequerefno",
    "chequereferenceno",
    "chequenumber",
    "chequeno",
    "chqno",
    "referenceno",
    "referencenumber",
    "refno",
    "reference",
    "utr",
  ],
  out: [
    "withdrawalamt",
    "withdrawalamount",
    "withdrawal",
    "withdrawals",
    "debitamount",
    "debit",
    "dr",
  ],
  in: [
    "depositamt",
    "depositamount",
    "deposit",
    "deposits",
    "creditamount",
    "credit",
    "cr",
  ],
  amount: ["transactionamount", "amount", "amt"],
  balance: [
    "closingbalance",
    "runningbalance",
    "balanceamount",
    "accountbalance",
    "balance",
    "bal",
  ],
}
const SIDES = ["drcr", "crdr", "debitcredit"]
type Columns = Record<keyof typeof NAMES | "amountSide" | "balanceSide", number>

/** Above the lines most banks print the name, address and account number. */
const MOST_ROWS_ABOVE = 60

function findColumns(row: string[]): Columns | null {
  const headings = row.map((cell) =>
    cell
      .toLowerCase()
      .replace(/\(.*?\)/g, "")
      .replace(/[^a-z]/g, "")
  )
  const columns = Object.fromEntries(
    Object.entries(NAMES).map(([key, names]) => [
      key,
      headings.findIndex((heading) => names.includes(heading)),
    ])
  ) as Columns
  if (columns.date < 0) columns.date = columns.valueDate
  // "Dr / Cr" stands beside a single amount, beside the balance, or beside both.
  const sides = headings.flatMap((heading, index) =>
    SIDES.includes(heading) ? [index] : []
  )
  const hasBoth = columns.out >= 0 && columns.in >= 0
  columns.amountSide = hasBoth ? -1 : (sides[0] ?? -1)
  columns.balanceSide = hasBoth ? (sides[0] ?? -1) : (sides[1] ?? -1)
  const hasAmount = hasBoth || columns.amount >= 0
  return columns.date >= 0 && columns.balance >= 0 && hasAmount ? columns : null
}

/**
 * "1,250.00 Dr", "(1,250.00)" and "-1250" are money that is missing. Empty and "-" are nothing.
 * Returns null when it is not an amount.
 */
function readAmount(text: string, side = ""): Paise | null {
  const plain = text.replace(/₹|INR|Rs\.?/gi, "").trim()
  if (plain === "" || plain === "-") return 0
  const match = /^([-+(]?)\s*([\d,]+(?:\.\d+)?)\)?\s*(cr|dr)?\.?$/i.exec(plain)
  const amount = match && parseRupees(match[2])
  if (amount === null || !match) return null
  const isDebit = (match[3] ?? side).trim().toLowerCase().startsWith("d")
  return match[1] === "-" || match[1] === "(" || isDebit ? 0 - amount : amount
}

/** Each balance has to be the one before it plus the amount. */
const firstBreak = (lines: BankLineValues[]) =>
  lines.findIndex(
    (line, index) => index > 0 && lines[index - 1].balance + line.amount !== line.balance
  )

/**
 * Reads the CSV file of a bank, oldest line first. Throws a message for the person when something
 * cannot be read. The running balance proves that no line is missing and every amount is right.
 */
export function readStatementFile(content: string): BankLineValues[] {
  if (content.includes("\0"))
    throw new Error(
      "This is an Excel file. Open it, save it as CSV, and choose that file."
    )
  let rows: string[][] = []
  let start = -1
  for (const separator of [",", "\t", ";", "|"]) {
    rows = readCsv(content, separator)
    start = rows.slice(0, MOST_ROWS_ABOVE).findIndex((row) => findColumns(row) !== null)
    if (start >= 0) break
  }
  if (start < 0)
    throw new Error(
      "This file has no line that names the columns Date, Withdrawal, Deposit and Balance. Save the bank's file as CSV and try again."
    )
  const columns = findColumns(rows[start])!
  const lines = rows
    .slice(start + 1)
    .map((row) => readRow(row, columns))
    .filter((line) => line !== null)
  if (lines.length === 0) throw new Error("This file has no lines with money in or out.")

  const wrong = firstBreak(lines)
  if (wrong < 0) return lines
  // Some banks put the newest line first.
  const turned = lines.toReversed()
  if (firstBreak(turned) < 0) return turned
  const line = lines[wrong]
  throw new Error(
    `The balance of ${formatMoney(line.balance)} on ${formatDate(line.date)} does not follow from the line before it. A line is missing, or the file was changed.`
  )
}

function readRow(row: string[], columns: Columns): BankLineValues | null {
  // Excel writes ="00123" to keep the zeros.
  const cell = (column: number) =>
    (row[column] ?? "").replace(/^="?(.*?)"?$/, "$1").trim()
  const unreadable = () =>
    new Error(`This line cannot be read: ${row.filter(Boolean).join(", ").slice(0, 120)}`)

  const dateText = cell(columns.date).replace(/\s+\d{1,2}:\d{2}.*$/, "")
  const date = readDay(dateText)
  if (!date) {
    // Titles and totals have no date. A day such as 31/02 is a mistake.
    if (/^\d{1,4}[/.-]\d/.test(dateText)) throw unreadable()
    return null
  }
  let amount: Paise | null
  if (columns.out >= 0 && columns.in >= 0) {
    const [paid, received] = [readAmount(cell(columns.out)), readAmount(cell(columns.in))]
    amount = paid === null || received === null ? null : received - Math.abs(paid)
  } else amount = readAmount(cell(columns.amount), cell(columns.amountSide))
  if (amount === null) throw unreadable()
  // Such as a line that only says what the opening balance was.
  if (amount === 0) return null

  const balanceText = cell(columns.balance)
  const balance = readAmount(balanceText, cell(columns.balanceSide))
  if (balance === null || balanceText === "") throw unreadable()
  return {
    date,
    description: cell(columns.description).replace(/\s+/g, " ").slice(0, 300),
    reference: cell(columns.reference)
      .replace(/^[-0]+$/, "")
      .slice(0, 100),
    amount,
    balance,
  }
}
