import { beforeAll, describe, expect, it } from "vitest"
import { addDays } from "@/shared/dates"
import type { Report } from "@/shared/reports/report"
import { createOrganisation, join, superuser, TODAY, type Person } from "./browser"
import { openShop, PAY, type Shop } from "./trade"

const LOAD = `mutation($at: PlaceInput!, $accountId: ID!, $statementId: ID, $fileName: String!, $lines: [BankLineInput!]!) {
  loadBankLines(at: $at, accountId: $accountId, statementId: $statementId, fileName: $fileName, lines: $lines) { statementId added } }`
const REMOVE = `mutation($at: PlaceInput!, $id: ID!) { removeBankStatement(at: $at, id: $id) }`
const MATCH = `mutation($at: PlaceInput!, $accountId: ID!, $matches: [BankMatchInput!]!) { matchBankLines(at: $at, accountId: $accountId, matches: $matches) }`
const UNDO = `mutation($at: PlaceInput!, $id: ID!) { undoBankMatch(at: $at, id: $id) }`
const WRITE = `mutation($at: PlaceInput!, $accountId: ID!, $lineId: ID!, $values: BankEntryInput!) { writeBankEntry(at: $at, accountId: $accountId, lineId: $lineId, values: $values) }`
const OVERVIEW = `query($at: PlaceInput!, $accountId: ID!) { bankOverview(at: $at, accountId: $accountId) {
  day atBank inBooks before onlyBank { count amount } onlyBooks { count amount } } }`
const SUGGESTIONS = `query($at: PlaceInput!, $accountId: ID!) { bankSuggestions(at: $at, accountId: $accountId) {
  total rows { reason lines { id } entries { entryId lineNumber } } } }`
const LINES = `query($at: PlaceInput!, $accountId: ID!, $first: Int, $after: String, $search: String) {
  openBankLines(at: $at, accountId: $accountId, first: $first, after: $after, search: $search) { total nextCursor rows { id description amount waitingJournalId } } }`
const ENTRIES = `query($at: PlaceInput!, $accountId: ID!, $fits: Paise, $everyDay: Boolean, $search: String) {
  openBookEntries(at: $at, accountId: $accountId, fits: $fits, everyDay: $everyDay, search: $search) { total rows { entryId lineNumber amount memo link } } }`
const MATCHES = `query($at: PlaceInput!, $accountId: ID!) { bankMatches(at: $at, accountId: $accountId) {
  total rows { id completeOn lines { id amount } entries { entryId amount } } } }`
const STATEMENTS = `query($at: PlaceInput!, $accountId: ID!) { bankStatements(at: $at, accountId: $accountId) { id fileName lines matched } }`
const REPORT = `query($at: PlaceInput!, $request: ReportInput!) { report(at: $at, request: $request) { tables { title rows { kind cells } } notes } }`

type Overview = {
  day: string
  atBank: number
  inBooks: number
  before: number
  onlyBank: { count: number; amount: number }
  onlyBooks: { count: number; amount: number }
} | null
type Entry = {
  entryId: string
  lineNumber: number
  amount: number
  memo: string
  link: string | null
}
type Line = {
  id: string
  description: string
  amount: number
  waitingJournalId: string | null
}

const day = (ago: number) => addDays(TODAY, -ago)

let shop: Shop
let accountant: Person
let bank: string
/** What the bank did, oldest first. The balance before was ₹1,000. */
const moves: [ago: number, amount: number, text: string][] = [
  [20, 700_000, "NEFT LAKSHMI STORES UTR778899"],
  [18, 300_000, "CASH DEPOSIT"],
  [12, -250_000, "CHQ 000123 ERODE MILLS"],
  [6, -5_900, "SERVICE CHARGES"],
  [5, 1_200, "INTEREST"],
  [2, -90_000, "UPI PART ONE"],
  [2, -60_000, "UPI PART TWO"],
]
let balance = 100_000
const file = moves.map(([ago, amount, description]) => ({
  date: day(ago),
  description,
  reference: "",
  amount,
  balance: (balance += amount),
}))

const args = (more: object = {}) => ({ at: shop.at, accountId: bank, ...more })
const load = (lines: object[], more: object = {}, person = accountant) =>
  person.browser.send(LOAD, args({ fileName: "december.csv", lines, ...more }))
const get = <Value>(query: string, more: object = {}) =>
  accountant.browser.do<Value>(query, args(more))
const lineOf = async (text: string) =>
  (await get<{ rows: Line[] }>(LINES, { search: text })).rows[0]
const match = (matches: object[], person = accountant) =>
  person.browser.send(MATCH, args({ matches }))

/** The promise of this screen: the parts always explain the whole difference. */
async function checkAddsUp() {
  const view = (await get<Overview>(OVERVIEW))!
  expect(view.inBooks - view.onlyBooks.amount + view.onlyBank.amount + view.before).toBe(
    view.atBank
  )
  return view
}

beforeAll(async () => {
  shop = await openShop()
  bank = shop.known.bank
  accountant = await join(shop.place, "Accountant")
  const pay = (
    kind: string,
    contact: string,
    amount: number,
    ago: number,
    more: object = {}
  ) =>
    shop.owner.browser.do<{ id: string }>(PAY, {
      at: shop.at,
      kind,
      values: shop.payment(contact, amount, [], { date: day(ago), ...more }),
    })
  const { customer, vendor } = shop.known
  await pay("received", customer, 700_000, 21, { reference: "UTR-778899" })
  await pay("received", customer, 700_000, 19)
  await pay("received", customer, 300_000, 19, {
    branchId: shop.place.branchId("madurai"),
  })
  await pay("paid", vendor, 250_000, 16)
  await pay("paid", vendor, 150_000, 3)
  const wrong = await pay("received", customer, 44_000, 8)
  await shop.owner.browser.do(
    `mutation($at: PlaceInput!, $id: ID!) { cancelPayment(at: $at, id: $id) }`,
    { at: shop.at, id: wrong.id }
  )
})

describe("loading statements", () => {
  it("adds only what is new, whatever the order and overlap of the files", async () => {
    expect((await load(file.slice(2, 5))).data?.loadBankLines).toMatchObject({ added: 3 })
    expect((await load(file.slice(2, 5))).data?.loadBankLines).toEqual({
      added: 0,
      statementId: null,
    })
    expect((await load(file.slice(0, 3))).data?.loadBankLines).toMatchObject({ added: 2 })
    expect((await load(file)).data?.loadBankLines).toMatchObject({ added: 2 })
    expect(await get(LINES)).toMatchObject({ total: 7 })
    const list = await get<{ lines: number }[]>(STATEMENTS)
    expect(list.map((entry) => entry.lines).sort()).toEqual([2, 2, 3])
  })
  it("refuses a gap, a changed balance, future days and accounts without money", async () => {
    const next = { ...file[6], amount: 500, balance: file[6].balance + 900 }
    expect((await load([next])).error).toMatchObject({ code: "CONFLICT", field: "gap" })
    const future = { ...file[6], date: addDays(TODAY, 1), amount: 500 }
    expect((await load([future])).error?.message).toMatch(/still to come/)
    const middle = { ...file[6], amount: 100, balance: file[6].balance + 100 }
    const broken = { ...middle, amount: 100, balance: middle.balance + 999 }
    expect((await load([middle, broken])).error?.code).toBe("CONFLICT")
    expect(await get(LINES)).toMatchObject({ total: 7 })
    const other = await load([file[0]], { accountId: shop.known.differences })
    expect(other.error?.code).toBe("NOT_FOUND")
  })
  it("adds two files at the same moment only once", async () => {
    const more = [10_000, -10_000].map((amount, index) => ({
      ...file[6],
      description: "BACK AND FORTH",
      amount,
      balance: file[6].balance + (index === 0 ? amount : 0),
    }))
    const both = await Promise.all([load(more), load(more)])
    const added = both.map(
      (reply) => (reply.data?.loadBankLines as { added: number }).added
    )
    expect(added.sort()).toEqual([0, 2])
    await checkAddsUp()
  })
  it("removes a file again, but not one from the middle", async () => {
    const list = await get<{ id: string; lines: number; fileName: string }[]>(STATEMENTS)
    const remove = (id: string) => accountant.browser.send(REMOVE, { at: shop.at, id })
    const middle = list.find((entry) => entry.lines === 3)!
    expect((await remove(middle.id)).error?.message).toMatch(/both sides/)
    expect((await remove(list[0].id)).error).toBeUndefined()
    expect(await get(LINES)).toMatchObject({ total: 7 })
  })
})

describe("matching", () => {
  it("explains the difference before anything is matched", async () => {
    const view = await checkAddsUp()
    // One receipt is a day older than the first statement, so it counts as before.
    expect(view).toMatchObject({ day: day(2), before: -600_000, onlyBank: { count: 7 } })
  })
  it("suggests what is certain, and matches it at once", async () => {
    const { rows } = await get<{
      rows: { reason: string; lines: { id: string }[]; entries: Entry[] }[]
    }>(SUGGESTIONS)
    expect(rows.map((row) => row.reason).sort()).toEqual([
      "amount",
      "amount",
      "cancelled",
      "reference",
    ])
    const reply = await match(
      rows.map((row) => ({
        lineIds: row.lines.map((line) => line.id),
        entries: row.entries.map(({ entryId, lineNumber }) => ({ entryId, lineNumber })),
      }))
    )
    expect(reply.error).toBeUndefined()
    expect(await get(SUGGESTIONS)).toMatchObject({ total: 0 })
    expect(await checkAddsUp()).toMatchObject({ before: 100_000, onlyBank: { count: 4 } })
  })
  it("matches two lines with one entry, and shows entries of that amount first", async () => {
    const [one, two] = [await lineOf("PART ONE"), await lineOf("PART TWO")]
    const { rows } = await get<{ rows: Entry[] }>(ENTRIES, { fits: -150_000 })
    expect(rows[0]).toMatchObject({
      amount: -150_000,
      link: expect.stringMatching(/^\/purchases\/payments\//),
    })
    const entries = [{ entryId: rows[0].entryId, lineNumber: rows[0].lineNumber }]
    const short = await match([{ lineIds: [one.id], entries }])
    expect(short.error?.message).toMatch(/differ by ₹600.00/)
    expect((await match([{ lineIds: [one.id, two.id], entries }])).error).toBeUndefined()
    const again = await match([{ lineIds: [one.id, two.id], entries }])
    expect(again.error?.code).toBe("CONFLICT")
    await checkAddsUp()
  })
  it("writes what only the bank knows into the books, and matches it", async () => {
    const accounts = await shop.owner.browser.do<
      { id: string; name: string; type: string }[]
    >(
      `query($at: PlaceInput!, $on: Day!) { accounts(at: $at, on: $on) { id name type } }`,
      { at: shop.at, on: TODAY }
    )
    const expense = accounts.find((account) => account.type === "expense")!
    const charge = await lineOf("SERVICE CHARGES")
    const values = {
      branchId: shop.place.branchId("chennai"),
      accountId: expense.id,
      date: day(6),
      memo: "Bank charges",
    }
    const before = await shop.balance(expense.name)
    const write = (lineId: string, more: object = {}) =>
      accountant.browser.send(WRITE, args({ lineId, values: { ...values, ...more } }))
    expect((await write(charge.id, { accountId: bank })).error?.field).toBe("accountId")
    const both = await Promise.all([write(charge.id), write(charge.id)])
    expect(both.filter((reply) => reply.error)).toHaveLength(1)
    expect(await shop.balance(expense.name)).toBe(before + 5_900)
    expect(await lineOf("SERVICE CHARGES")).toBeUndefined()
    await checkAddsUp()
    await shop.checkBooks()
  })
  it("waits when the journal needs approval, and suggests it once it is posted", async () => {
    await shop.owner.browser.do(
      `mutation($at: PlaceInput!, $steps: RuleDocument!) { saveApprovalRule(at: $at, kind: "journal", name: "All journals", active: true, conditions: [], steps: $steps) }`,
      {
        at: shop.at,
        steps: [{ approvers: [{ type: "right" }], needs: "one", timeLimit: null }],
      }
    )
    const interest = await lineOf("INTEREST")
    const income = await shop.owner.browser.do<{ id: string; type: string }[]>(
      `query($at: PlaceInput!, $on: Day!) { accounts(at: $at, on: $on) { id type } }`,
      { at: shop.at, on: TODAY }
    )
    const values = {
      branchId: shop.place.branchId("chennai"),
      accountId: income.find((account) => account.type === "income")!.id,
      date: day(5),
      memo: "Interest from the bank",
    }
    const written = await accountant.browser.send(
      WRITE,
      args({ lineId: interest.id, values })
    )
    expect(written.data?.writeBankEntry).toBe(true)
    expect((await lineOf("INTEREST")).waitingJournalId).not.toBeNull()
    const twice = await accountant.browser.send(
      WRITE,
      args({ lineId: interest.id, values })
    )
    expect(twice.error?.message).toMatch(/already written/)
    const [request] = await shop.owner.browser.do<{ id: string }[]>(
      `query($at: PlaceInput!) { approvalsWaitingForMe(at: $at) { id } }`,
      { at: shop.at }
    )
    await shop.owner.browser.do(
      `mutation($at: PlaceInput!, $id: ID!) { decideApproval(at: $at, id: $id, approve: true, comment: "Checked") }`,
      { at: shop.at, id: request.id }
    )
    expect(await get(SUGGESTIONS)).toMatchObject({ rows: [{ reason: "written" }] })
  })
  it("takes a match apart again, and keeps its file until then", async () => {
    const [statement] = await get<{ id: string }[]>(STATEMENTS)
    const refused = await accountant.browser.send(REMOVE, {
      at: shop.at,
      id: statement.id,
    })
    expect(refused.error?.message).toMatch(/matched/)
    const { rows, total } = await get<{
      total: number
      rows: { id: string; lines: Line[]; entries: Entry[] }[]
    }>(MATCHES)
    for (const row of rows)
      expect(row.lines.reduce((all, line) => all + line.amount, 0)).toBe(
        row.entries.reduce((all, entry) => all + entry.amount, 0)
      )
    const two = rows.find((row) => row.lines.length === 2)!
    const undo = () => accountant.browser.send(UNDO, { at: shop.at, id: two.id })
    expect((await undo()).error).toBeUndefined()
    expect((await undo()).error?.code).toBe("NOT_FOUND")
    expect(await get(MATCHES)).toMatchObject({ total: total - 1 })
    await checkAddsUp()
  })
  it("prints the same figures, also for a day in the past", async () => {
    for (const ago of [2, 13, 19]) {
      const { tables } = await get<Report>(REPORT, {
        request: { id: "bankMatching", view: "one", from: day(ago), to: day(ago) },
      })
      const amounts = tables[0].rows
        .filter((row) => row.cells.length === 3)
        .map((row) => Number(row.cells[2]))
      const atBank = amounts.pop()!
      expect(amounts.reduce((all, amount) => all + amount, 0)).toBe(atBank)
      const last = file.findLast((line) => line.date <= day(ago))!
      expect(atBank).toBe(last.balance)
    }
  })
})

describe("who may do it", () => {
  it("only people who work with every branch", async () => {
    const [local, auditor, sales, stranger] = await Promise.all([
      join(shop.place, "Accountant", "chennai"),
      join(shop.place, "Auditor"),
      join(shop.place, "Sales"),
      createOrganisation("Other"),
    ])
    for (const person of [local, sales, stranger.owner]) {
      expect((await person.browser.send(OVERVIEW, args())).error).toBeDefined()
      expect((await load(file, {}, person)).error).toBeDefined()
    }
    expect((await auditor.browser.send(OVERVIEW, args())).error).toBeUndefined()
    expect((await load(file, {}, auditor)).error?.code).toBe("NOT_ALLOWED")
    // Their own organisation, but with ids of this one.
    const theirs = { at: stranger.at, accountId: bank }
    expect((await stranger.owner.browser.send(OVERVIEW, theirs)).error?.code).toBe(
      "NOT_FOUND"
    )
  })
  it("keeps the rules when the app has a mistake", async () => {
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select id, org_id, account_id, match_id from bank_lines where account_id = $1 and match_id is not null limit 1`,
        [bank]
      )
      const [line] = rows
      await expect(
        client.query(`update bank_lines set match_id = null where id = $1`, [line.id])
      ).rejects.toThrow(/does not add up/)
      await expect(
        client.query(`delete from bank_lines where id = $1`, [line.id])
      ).rejects.toThrow(/still needed/)
      await expect(
        client.query(
          `insert into bank_lines (org_id, account_id, statement_id, position, date, description, amount, balance)
           select org_id, account_id, statement_id, 500, date, '', 5, 5 from bank_lines where id = $1`,
          [line.id]
        )
      ).rejects.toThrow(/do not follow/)
    })
  })
})
