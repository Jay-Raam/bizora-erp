import { describe, expect, it } from "vitest"
import {
  deadlines,
  fits,
  isStepDone,
  type TaskState,
} from "@/server/modules/approvals/approvals.rules"
import {
  entryNumber,
  isBalanced,
  reverseLines,
} from "@/server/modules/ledger/ledger.rules"
import { journalFormSchema } from "@/shared/accounting/journal.schema"
import { financialYear, startOfFinancialYear, todayInIndia } from "@/shared/dates"
import { parseRupees, toRupeesText } from "@/shared/money"

describe("amounts typed by people", () => {
  it.each([
    ["1,00,000.50", 10000050],
    ["0.1", 10],
    ["₹ 25", 2500],
    ["9999999999999.99", null],
    ["12.345", null],
    ["-5", null],
    ["1e3", null],
    ["abc", null],
  ])("%s is %s paise", (text, paise) => expect(parseRupees(text)).toBe(paise))
  it("comes back the same", () =>
    expect(parseRupees(toRupeesText(123456789))).toBe(123456789))
})

describe("financial years", () => {
  it("start on 1 April", () => {
    expect(financialYear("2027-03-31")).toBe("26-27")
    expect(financialYear("2027-04-01")).toBe("27-28")
    expect(startOfFinancialYear("2027-02-10")).toBe("2026-04-01")
  })
  it("use the day in India", () => {
    expect(todayInIndia(Date.parse("2027-03-31T18:29:00Z"))).toBe("2027-03-31")
    expect(todayInIndia(Date.parse("2027-03-31T18:30:00Z"))).toBe("2027-04-01")
  })
})

describe("ledger rules", () => {
  const lines = [
    { accountId: "a", debit: 500, credit: 0, note: "" },
    { accountId: "b", debit: 0, credit: 500, note: "" },
  ]
  it("knows when an entry balances", () => {
    expect(isBalanced(lines)).toBe(true)
    expect(isBalanced([lines[0], { ...lines[1], credit: 499 }])).toBe(false)
    expect(isBalanced([])).toBe(false)
  })
  it("a reversal cancels exactly", () => {
    const both = [...lines, ...reverseLines(lines)]
    for (const id of ["a", "b"]) {
      const own = both.filter((line) => line.accountId === id)
      expect(own.reduce((total, line) => total + line.debit - line.credit, 0)).toBe(0)
    }
  })
  it("writes numbers people can read", () =>
    expect(entryNumber("JV", "CHN", "26-27", 7)).toBe("JV/CHN/26-27/0007"))
})

describe("the journal form", () => {
  const account = "01a2a332-30a5-7fcb-8819-dfccb7a56abf"
  const form = (debit: string, credit: string) => ({
    branchId: account,
    date: "2026-12-01",
    memo: "Rent",
    lines: [
      { accountId: account, debit, credit, note: "" },
      { accountId: account, debit: "", credit: "10", note: "" },
    ],
  })
  it("reads text as exact paise", () => {
    expect(journalFormSchema.parse(form("1,500.50", "")).lines[0]).toMatchObject({
      debit: 150050,
      credit: 0,
    })
  })
  it.each([
    ["both sides", "5", "5"],
    ["no side", "", ""],
    ["words", "five", ""],
  ])("refuses a line with %s", (_, debit, credit) => {
    expect(journalFormSchema.safeParse(form(debit, credit)).success).toBe(false)
  })
})

describe("approval rules", () => {
  const facts = { amount: 5000, branchId: "chennai", requesterRoleIds: ["sales"] }
  it("fits only when every condition is true", () => {
    expect(fits([], facts)).toBe(true)
    expect(
      fits(
        [
          { fact: "amount", is: "above", paise: 4999 },
          { fact: "branch", branchId: "chennai" },
        ],
        facts
      )
    ).toBe(true)
    expect(fits([{ fact: "amount", is: "above", paise: 5000 }], facts)).toBe(false)
    expect(fits([{ fact: "amount", is: "upTo", paise: 5000 }], facts)).toBe(true)
    expect(fits([{ fact: "requesterRole", roleId: "hr" }], facts)).toBe(false)
    expect(
      fits([{ fact: "amount", is: "above", paise: 0 }], { ...facts, amount: null })
    ).toBe(false)
  })

  const task = (
    decision: TaskState["decision"],
    more: Partial<TaskState> = {}
  ): TaskState => ({ decision, escalated: false, active: true, ...more })
  it.each<[string, "one" | "all", TaskState[], boolean]>([
    ["one of two", "one", [task("approved"), task(null)], true],
    ["one of two, all needed", "all", [task("approved"), task(null)], false],
    ["both", "all", [task("approved"), task("approved")], true],
    [
      "the other has left",
      "all",
      [task("approved"), task(null, { active: false })],
      true,
    ],
    [
      "everybody has left and nobody approved",
      "all",
      [task(null, { active: false })],
      false,
    ],
    [
      "someone it was passed on to",
      "all",
      [task(null), task("approved", { escalated: true })],
      true,
    ],
    ["nobody", "one", [], false],
  ])("a step with %s (%s): %s", (_, needs, tasks, done) =>
    expect(isStepDone(needs, tasks)).toBe(done)
  )

  it("reminds when a quarter of the time is left", () => {
    const step = {
      approvers: [{ type: "owner" as const }],
      needs: "one" as const,
      timeLimit: { minutes: 8 * 60, then: { action: "expire" as const } },
    }
    const { dueAt, remindAt } = deadlines(step, new Date("2026-12-01T00:00:00Z"))
    expect(dueAt?.toISOString()).toBe("2026-12-01T08:00:00.000Z")
    expect(remindAt?.toISOString()).toBe("2026-12-01T06:00:00.000Z")
  })
})
