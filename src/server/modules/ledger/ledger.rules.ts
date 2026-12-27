import type { JournalLine } from "../../db/schema"

/** A line may belong to another branch than the entry, such as rent one branch pays for another. */
export type BranchLine = JournalLine & { branchId?: string }
import { journalTotals } from "@/shared/accounting/journal.schema"

/** The same entry with its sides swapped, which cancels the first one exactly. */
export function reverseLines<Line extends JournalLine>(lines: Line[]): Line[] {
  return lines.map((line) => ({ ...line, debit: line.credit, credit: line.debit }))
}

export function isBalanced(lines: JournalLine[]): boolean {
  const { debit, difference } = journalTotals(lines)
  return lines.length >= 2 && debit > 0 && difference === 0
}

/** "JV/CHN/26-27/0001" */
export function entryNumber(
  series: string,
  branchCode: string,
  year: string,
  count: number
): string {
  return `${series}/${branchCode}/${year}/${String(count).padStart(4, "0")}`
}

/**
 * Makes every branch balance by itself. When one branch pays for another, each gets a line on
 * the "Between branches" account. Over the whole organisation these cancel out.
 */
export function balanceBranches(
  lines: BranchLine[],
  homeBranchId: string,
  betweenBranches: string
): Required<BranchLine>[] {
  const placed = lines.map((line) => ({
    ...line,
    branchId: line.branchId ?? homeBranchId,
  }))
  const missing = new Map<string, number>()
  for (const line of placed) {
    missing.set(
      line.branchId,
      (missing.get(line.branchId) ?? 0) + line.debit - line.credit
    )
  }
  const extra = [...missing].filter(([, difference]) => difference !== 0)
  return [
    ...placed,
    ...extra.map(([branchId, difference]) => ({
      accountId: betweenBranches,
      branchId,
      debit: Math.max(-difference, 0),
      credit: Math.max(difference, 0),
      note: "",
    })),
  ]
}
