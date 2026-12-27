import { describe, expect, it } from "vitest"
import {
  placeLines,
  suggestMatches,
  type OpenEntry,
  type OpenLine,
} from "@/server/modules/bank/bank.rules"
import { readStatementFile } from "@/shared/bank/statement-file"
import { readCsv } from "@/shared/csv"
import { readDay } from "@/shared/dates"

describe("reading a bank's file", () => {
  it("reads one with separate columns, and what is printed above and below", () => {
    const lines = readStatementFile(
      [
        "XYZ BANK LTD,,,,,,",
        "Account No :,'50100000000000,,,,,",
        "",
        "Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance",
        '01/12/26,"NEFT CR-ANITHA, CHENNAI",0000123456,01/12/26,,"1,05,000.50","2,05,000.50"',
        "02/12/26,CHQ PAID,000000,02/12/26,5000.25,,200000.25",
        ",,,,,,",
        "STATEMENT SUMMARY,,,,,,",
        "Opening Balance,,,Debits,5000.25,105000.50,200000.25",
      ].join("\r\n")
    )
    expect(lines).toEqual([
      {
        date: "2026-12-01",
        description: "NEFT CR-ANITHA, CHENNAI",
        reference: "0000123456",
        amount: 1_05_000_50,
        balance: 2_05_000_50,
      },
      {
        date: "2026-12-02",
        description: "CHQ PAID",
        reference: "",
        amount: -5000_25,
        balance: 2_00_000_25,
      },
    ])
  })
  it("reads tabs, written months, and the zeros Excel keeps", () => {
    const [line] = readStatementFile(
      'Txn Date\tValue Date\tDescription\tRef No./Cheque No.\tDebit\tCredit\tBalance\n1 Dec 2026\t1 Dec 2026\tBY TRANSFER\t="00771"\t\t250.00\t1,250.00'
    )
    expect(line).toMatchObject({ date: "2026-12-01", reference: "00771", amount: 250_00 })
  })
  it("reads one amount column with the side beside it, and an overdrawn balance", () => {
    const lines = readStatementFile(
      "Transaction Date,Description,Amount (INR),Dr / Cr,Balance (INR),Dr / Cr\n01-12-2026,CHARGES,300.00,DR,200.00,DR\n02-12-2026,CASH,500.00,CR,300.00,CR"
    )
    expect(lines.map(({ amount, balance }) => [amount, balance])).toEqual([
      [-300_00, -200_00],
      [500_00, 300_00],
    ])
  })
  it("turns a file around that starts with the newest line", () => {
    const lines = readStatementFile(
      "Date,Particulars,Debit,Credit,Balance\n03/12/2026,C,,5,115\n02/12/2026,B,,10,110\n01/12/2026,A,,20,100"
    )
    expect(lines.map((line) => line.description)).toEqual(["A", "B", "C"])
  })
  it("refuses a file with a missing or changed line", () => {
    const head = "Date,Particulars,Debit,Credit,Balance\n01/12/2026,A,,20,100\n"
    expect(() =>
      readStatementFile(`${head}02/12/2026,B,,10,110\n03/12/2026,D,,5,125`)
    ).toThrow(/does not follow/)
    expect(() => readStatementFile(`${head}31/02/2026,B,,10,110`)).toThrow(
      /cannot be read/
    )
    expect(() => readStatementFile(`${head}02/12/2026,B,,ten,110`)).toThrow(
      /cannot be read/
    )
    expect(() => readStatementFile(`${head}02/12/2026,B,,10,`)).toThrow(/cannot be read/)
    expect(() => readStatementFile("a,b\n1,2")).toThrow(/names the columns/)
    expect(() => readStatementFile("Date,Debit,Credit,Balance\n")).toThrow(/no lines/)
  })
  it("reads quotes, line breaks in quotes and dates as spreadsheets write them", () => {
    expect(readCsv('a,"b ""c""\nd"\r\n\r\n1,2', ",")).toEqual([
      ["a", 'b "c"\nd'],
      ["1", "2"],
    ])
    expect(
      ["23/12/2026", "23-12-26", "23 Dec 2026", "23-DEC-26", "2026-12-23"].map(readDay)
    ).toEqual(Array(5).fill("2026-12-23"))
    expect(["31/02/2026", "1 Foo 2026", "", "12/2026"].map(readDay)).toEqual([
      null,
      null,
      null,
      null,
    ])
  })
})

/** Lines from amounts, starting with 1,000 at the bank. One line for each day. */
function chain(amounts: number[], start = 1, opening = 1000) {
  let balance = opening
  return amounts.map((amount, index) => ({
    date: `2026-12-${String(start + index).padStart(2, "0")}`,
    amount,
    balance: (balance += amount),
  }))
}
describe("where a file belongs", () => {
  const all = chain([10, 20, -5, 30, 40, -7])
  const stored = all.slice(2, 4).map((line, index) => ({ ...line, position: index }))

  it("finds the place before, after, inside and around what is stored", () => {
    expect(placeLines(all, [])).toBe(0)
    expect(placeLines(all.slice(4), stored)).toBe(2)
    expect(placeLines(all.slice(0, 2), stored)).toBe(-2)
    expect(placeLines(all.slice(3), stored)).toBe(1)
    expect(placeLines(all.slice(0, 3), stored)).toBe(-2)
    expect(placeLines(all.slice(3, 4), stored)).toBe(1)
    expect(placeLines(all, stored)).toBe(-2)
  })
  it("refuses a gap, another account and changed lines", () => {
    expect(placeLines(all.slice(5), stored)).toBeNull()
    expect(placeLines(all.slice(0, 1), stored)).toBeNull()
    expect(placeLines(chain([10, 20, -5], 1, 5000), stored)).toBeNull()
    expect(placeLines([all[2], { ...all[3], date: "2026-12-30" }], stored)).toBeNull()
  })
  it("keeps two lines of a day that look the same", () => {
    const day = "2026-12-05"
    const twice = [
      { date: day, amount: 100, balance: 1100 },
      { date: day, amount: -100, balance: 1000 },
      { date: day, amount: 100, balance: 1100 },
    ]
    const both = twice.slice(0, 2).map((line, index) => ({ ...line, position: index }))
    expect(placeLines(twice, both)).toBe(0)
    expect(placeLines(twice.slice(2), both)).toBe(0)
  })
})

describe("suggestions", () => {
  const line = (id: string, amount: number, more: Partial<OpenLine> = {}): OpenLine => ({
    id,
    amount,
    date: "2026-12-10",
    text: "",
    journalId: null,
    ...more,
  })
  const entry = (
    id: string,
    amount: number,
    more: Partial<OpenEntry> = {}
  ): OpenEntry => ({
    id: `${id}|1`,
    entryId: id,
    amount,
    date: "2026-12-08",
    reference: "",
    journalId: null,
    reversesId: null,
    ...more,
  })

  it("puts together what can only go with each other", () => {
    expect(suggestMatches([line("a", 500)], [entry("x", 500), entry("y", 600)])).toEqual([
      { lineIds: ["a"], entryIds: ["x|1"], reason: "amount" },
    ])
  })
  it("leaves it to the person when there are two of the same amount", () => {
    expect(suggestMatches([line("a", 500)], [entry("x", 500), entry("y", 500)])).toEqual(
      []
    )
    expect(suggestMatches([line("a", 500), line("b", 500)], [entry("x", 500)])).toEqual(
      []
    )
  })
  it("tells the same amounts apart by the reference", () => {
    const found = suggestMatches(
      [line("a", 500, { text: "NEFT N-334 455 Lakshmi" }), line("b", 500)],
      [entry("x", 500), entry("y", 500, { reference: "N334455" })]
    )
    expect(found).toEqual([
      { lineIds: ["a"], entryIds: ["y|1"], reason: "reference" },
      { lineIds: ["b"], entryIds: ["x|1"], reason: "amount" },
    ])
  })
  it("does not go too far back, and does not mix money in and out", () => {
    expect(
      suggestMatches([line("a", 500)], [entry("x", 500, { date: "2026-11-20" })])
    ).toEqual([])
    expect(suggestMatches([line("a", 500)], [entry("x", -500)])).toEqual([])
  })
  it("stays quick when everything has the same amount", () => {
    const many = (count: number) =>
      Array.from({ length: count }, (_, index) => String(index))
    const started = performance.now()
    const found = suggestMatches(
      many(2000).map((id) => line(`l${id}`, 100)),
      many(5000).map((id) => entry(`e${id}`, 100, { reference: "UPI PAYMENT" }))
    )
    expect(found).toEqual([])
    expect(performance.now() - started).toBeLessThan(2000)
  })
  it("puts an entry with the one that cancels it", () => {
    const found = suggestMatches(
      [line("a", 500)],
      [entry("x", 500), entry("y", -500, { reversesId: "x" }), entry("z", 500)]
    )
    expect(found).toEqual([
      { lineIds: [], entryIds: ["x|1", "y|1"], reason: "cancelled" },
      { lineIds: ["a"], entryIds: ["z|1"], reason: "amount" },
    ])
  })
})
