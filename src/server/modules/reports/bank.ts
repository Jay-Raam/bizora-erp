import "server-only"
import { formatDate } from "@/shared/dates"
import type { ReportRow } from "@/shared/reports/report"
import { compareWithBank, listOpenOn } from "../bank/matching.service"
import { listBankAccounts } from "../bank/statements.service"
import { column, heading, money, row, total, type RunReport } from "./figures"

const COLUMNS = [column("What for"), column("Date", "date"), money("Amount")]

/** For each bank account: from the balance in the books to the balance at the bank. */
export const bankMatching: RunReport = async (workspace, { period }) => {
  const notes: string[] = []
  const tables = []
  for (const account of await listBankAccounts(workspace)) {
    if (!account.lastDay) continue
    const view = await compareWithBank(workspace, account.id, period.to)
    if (!view) {
      notes.push(`${account.name}: the statements start after this day.`)
      continue
    }
    if (account.lastDay < period.to)
      notes.push(
        `${account.name}: the bank's statements end on ${formatDate(account.lastDay)}. Load a newer one for this day.`
      )
    const { ofBank, ofBooks } = await listOpenOn(workspace, account.id, view)
    const rows: ReportRow[] = [total(["Balance in our books", null, view.inBooks])]
    if (ofBooks.length > 0) {
      rows.push(heading("In our books, but not at the bank"))
      for (const entry of ofBooks)
        rows.push(row([entry.text, entry.date, 0 - entry.amount]))
    }
    if (ofBank.length > 0) {
      rows.push(heading("At the bank, but not in our books"))
      for (const line of ofBank) rows.push(row([line.text, line.date, line.amount]))
    }
    if (view.before !== 0)
      rows.push(row(["Difference from before the first statement", null, view.before]))
    rows.push(total(["Balance at the bank", null, view.atBank]))
    tables.push({
      title: account.name,
      columns: COLUMNS,
      rows,
    })
  }
  if (tables.length === 0) {
    tables.push({ title: "Bank reconciliation", columns: COLUMNS, rows: [] })
    if (notes.length === 0) notes.push("No bank statement was loaded yet.")
  }
  return { tables, notes }
}
