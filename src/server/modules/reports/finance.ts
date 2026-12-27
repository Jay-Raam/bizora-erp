import "server-only"
import { sql } from "drizzle-orm"
import {
  addMonths,
  endOfMonth,
  periodBefore,
  startOfFinancialYear,
  yearBefore,
  type IsoDate,
  type Period,
} from "@/shared/dates"
import type { ReportView } from "@/shared/reports/catalog"
import type { ReportRow } from "@/shared/reports/report"
import type { AccountType } from "../../db/schema"
import type { Workspace } from "../access/workspace"
import {
  column,
  heading,
  listReport,
  money,
  row,
  select,
  total,
  type RunReport,
} from "./figures"

type Account = {
  id: string
  code: string
  name: string
  type: AccountType
  systemKey: string | null
}

/** One column of figures: a period, and one branch or all of them. */
type FigureColumn = { label: string; period: Period; branchId: string | null }

/** The columns a person asked for, side by side. */
function columnsFor(
  { access, scope }: Workspace,
  period: Period,
  view: ReportView
): FigureColumn[] {
  const all = { period, branchId: null }
  if (view === "previous" || view === "lastYear") {
    const earlier = view === "previous" ? periodBefore(period) : yearBefore(period)
    return [
      { ...all, label: "This period" },
      {
        label: view === "previous" ? "Before" : "Last year",
        period: earlier,
        branchId: null,
      },
    ]
  }
  const branches = access.branches.filter(
    (branch) => scope === "all" || scope.includes(branch.id)
  )
  if (view === "branches" && branches.length > 1) {
    return [
      ...branches.map((branch) => ({ label: branch.name, period, branchId: branch.id })),
      { ...all, label: "Total" },
    ]
  }
  return [{ ...all, label: "Amount" }]
}

type Sums = Map<string, number>

/** Credits minus debits, or debits minus credits, for each account and column. */
async function sumByAccount(
  workspace: Workspace,
  columns: FigureColumn[]
): Promise<{ accounts: Account[]; sums: Sums[] }> {
  const orgId = workspace.access.organisation.id
  const accounts = await select<Account>(
    workspace,
    sql`select id, code, name, type, system_key as "systemKey" from accounts
        where org_id = ${orgId} order by code`,
    []
  )
  // All periods in one pass over the ledger, because each pass takes time.
  const periods = columns.map(({ period }) => period)
  const first = periods.map(({ from }) => from).sort()[0]
  const last = periods
    .map(({ to }) => to)
    .sort()
    .at(-1)!
  const names = periods.map((_, index) => `sum${index}`)
  const lines = await select<
    { account: string; branch: string } & Record<string, unknown>
  >(
    workspace,
    sql`select account_id as account, branch_id as branch, ${sql.join(
      periods.map(
        ({ from, to }, index) =>
          sql`coalesce(sum(debit - credit) filter (where date between ${from} and ${to}), 0)::text as ${sql.identifier(names[index])}`
      ),
      sql`, `
    )} from ledger_days where org_id = ${orgId} and date between ${first} and ${last} group by 1, 2`,
    names
  )
  const sums = columns.map(({ branchId }, index) => {
    const column: Sums = new Map()
    for (const line of lines) {
      if (branchId && line.branch !== branchId) continue
      const net = line[names[index]] as number
      column.set(line.account, (column.get(line.account) ?? 0) + net)
    }
    return column
  })
  return { accounts, sums }
}

const FIRST_DAY: IsoDate = "1900-01-01"
const statementLink = (id: string, { from, to }: Period) =>
  `/accounting/accounts/${id}?from=${from}&to=${to}`

/** Adds the columns of several rows, one by one. */
const addUp = (lists: number[][], width: number) =>
  Array.from({ length: width }, (_, index) =>
    lists.reduce((sum, list) => sum + list[index], 0)
  )

/** What goods cost directly. The rest of the expenses comes after the gross profit. */
const DIRECT_COSTS = new Set(["cost_of_goods", "stock_differences"])

export const profitAndLoss: RunReport = async (workspace, { period, view }) => {
  const columns = columnsFor(workspace, period, view)
  const { accounts, sums } = await sumByAccount(workspace, columns)
  const rows: ReportRow[] = []

  /** Lists the accounts of one kind and returns their sums. `sign` makes the usual side positive. */
  function section(title: string, sign: 1 | -1, fits: (account: Account) => boolean) {
    const lines = accounts
      .filter(fits)
      .map((account) => ({
        account,
        amounts: sums.map((column) => sign * (column.get(account.id) ?? 0)),
      }))
      .filter(({ amounts }) => amounts.some((amount) => amount !== 0))
    rows.push(heading(title))
    for (const { account, amounts } of lines)
      rows.push(row([account.name, ...amounts], statementLink(account.id, period)))
    const totals = addUp(
      lines.map((line) => line.amounts),
      columns.length
    )
    rows.push(total([`Total ${title.toLowerCase()}`, ...totals]))
    return totals
  }

  const income = section("Income", -1, (account) => account.type === "income")
  const direct = section(
    "Cost of what was sold",
    1,
    (account) => account.type === "expense" && DIRECT_COSTS.has(account.systemKey ?? "")
  )
  const gross = income.map((amount, index) => amount - direct[index])
  rows.push(total(["Gross profit", ...gross]))
  const expenses = section(
    "Expenses",
    1,
    (account) => account.type === "expense" && !DIRECT_COSTS.has(account.systemKey ?? "")
  )
  rows.push(
    total(["Net profit", ...gross.map((amount, index) => amount - expenses[index])])
  )
  return {
    tables: [
      {
        title: "Profit and loss",
        columns: [column("Account"), ...columns.map(({ label }) => money(label))],
        rows,
      },
    ],
    notes: [],
  }
}

export const balanceSheet: RunReport = async (workspace, { period, view }) => {
  const columns = columnsFor(workspace, period, view)
  // Only the last day counts. Compared with one month earlier, not with the day before.
  if (view === "previous") {
    const to = addMonths(period.to, -1)
    const isMonthEnd = period.to === endOfMonth(period.to)
    columns[1].period = { from: to, to: isMonthEnd ? endOfMonth(to) : to }
  }
  // Everything ever posted, and this year alone, to tell this year's profit from earlier ones.
  const { accounts, sums: both } = await sumByAccount(workspace, [
    ...columns.map((entry) => ({
      ...entry,
      period: { from: FIRST_DAY, to: entry.period.to },
    })),
    ...columns.map((entry) => ({
      ...entry,
      period: { from: startOfFinancialYear(entry.period.to), to: entry.period.to },
    })),
  ])
  const sums = both.slice(0, columns.length)
  const thisYear = both.slice(columns.length)
  const isResult = (account: Account) =>
    account.type === "income" || account.type === "expense"
  const resultOf = (list: Sums[]) =>
    list.map(
      (column) =>
        -accounts.filter(isResult).reduce((sum, { id }) => sum + (column.get(id) ?? 0), 0)
    )
  const profitNow = resultOf(thisYear)
  const profitEarlier = resultOf(sums).map((all, index) => all - profitNow[index])

  const rows: ReportRow[] = []
  function section(
    title: string,
    type: AccountType,
    sign: 1 | -1,
    more: ReportRow[] = []
  ) {
    const lines = accounts
      .filter((account) => account.type === type)
      .map((account) => {
        const kept = account.systemKey === "retained_earnings"
        return {
          account,
          amounts: sums.map(
            (column, index) =>
              sign * (column.get(account.id) ?? 0) + (kept ? profitEarlier[index] : 0)
          ),
        }
      })
      .filter(({ amounts }) => amounts.some((amount) => amount !== 0))
      .map(({ account, amounts }) =>
        row(
          [account.name, ...amounts],
          statementLink(account.id, {
            from: startOfFinancialYear(period.to),
            to: period.to,
          })
        )
      )
    const all = [...lines, ...more]
    const totals = addUp(
      all.map((line) => line.cells.slice(1).map(Number)),
      columns.length
    )
    rows.push(heading(title), ...all, total([`Total ${title.toLowerCase()}`, ...totals]))
    return totals
  }

  section("Assets", "asset", 1)
  const owed = section("Liabilities", "liability", -1)
  const own = section("Equity", "equity", -1, [row(["Profit this year", ...profitNow])])
  rows.push(
    total(["Liabilities and equity", ...owed.map((amount, index) => amount + own[index])])
  )
  const labels = { "This period": "This day", Before: "One month before" } as Record<
    string,
    string
  >
  return {
    tables: [
      {
        title: "Balance sheet",
        columns: [
          column("Account"),
          ...columns.map(({ label }) => money(labels[label] ?? label)),
        ],
        rows,
      },
    ],
    notes: sums.some((column) =>
      accounts.some(
        ({ id, systemKey }) => systemKey === "between_branches" && column.get(id)
      )
    )
      ? [
          "Between branches is what one branch owes another, or goods that are still on the way to it.",
        ]
      : [],
  }
}

const FLOW_TITLES = {
  operating: "Everyday business",
  investing: "Investments",
  financing: "Owners and loans",
} as const

/**
 * The direct method: each entry that moved money shows the accounts on its other side. An entry
 * balances, so together they are exactly what the bank and cash accounts changed by.
 */
export const cashFlow: RunReport = async (workspace, { period, view }) => {
  const columns = columnsFor(workspace, period, view)
  const orgId = workspace.access.organisation.id
  type Flow = { id: string; name: string; flow: keyof typeof FLOW_TITLES; amount: number }
  const moneyAccounts = await select<{ id: string }>(
    workspace,
    sql`select id from accounts where org_id = ${orgId} and holds_money`,
    []
  )
  const isMoney = sql`l.account_id in (${sql.join(
    moneyAccounts.map(({ id }) => sql`${id}::uuid`),
    sql`, `
  )})`
  const flows: Flow[][] = []
  const openings: number[] = []
  const changes: number[] = []
  for (const { period: days, branchId } of columns) {
    const inBranch = branchId ? sql`and l.branch_id = ${branchId}` : sql``
    flows.push(
      await select<Flow>(
        workspace,
        // An entry has one date, so its other lines are found among the same days.
        sql`with moved as (
              select distinct entry_id${branchId ? sql`, branch_id` : sql``} from journal_lines l
              where l.org_id = ${orgId} and ${isMoney} and l.date between ${days.from} and ${days.to} ${inBranch}
            ), other as (
              select l.account_id, sum(l.credit - l.debit) as amount
              from journal_lines l
              join moved m on m.entry_id = l.entry_id ${branchId ? sql`and m.branch_id = l.branch_id` : sql``}
              where l.org_id = ${orgId} and l.date between ${days.from} and ${days.to} and not ${isMoney}
              group by 1
            )
            select a.id, a.name, a.cash_flow as flow, o.amount::text as amount
            from other o join accounts a on a.id = o.account_id order by a.code`,
        ["amount"]
      )
    )
    const [money] = await select<{ opening: number; change: number }>(
      workspace,
      sql`select coalesce(sum(l.debit - l.credit) filter (where l.date < ${days.from}), 0)::text as opening,
                 coalesce(sum(l.debit - l.credit) filter (where l.date >= ${days.from}), 0)::text as change
          from ledger_days l
          where l.org_id = ${orgId} and ${isMoney} and l.date <= ${days.to} ${inBranch}`,
      ["opening", "change"]
    )
    openings.push(money.opening)
    changes.push(money.change)
  }

  const names = new Map(flows.flat().map((flow) => [flow.id, flow]))
  const rows: ReportRow[] = []
  for (const [flow, title] of Object.entries(FLOW_TITLES)) {
    const lines = [...names.values()]
      .filter((entry) => entry.flow === flow)
      .map(({ id, name }) => {
        const amounts = flows.map(
          (list) => list.find((entry) => entry.id === id)?.amount ?? 0
        )
        return row([name, ...amounts], statementLink(id, period))
      })
      .filter((line) => line.cells.slice(1).some((amount) => amount !== 0))
    if (lines.length === 0) continue
    const totals = addUp(
      lines.map((line) => line.cells.slice(1).map(Number)),
      columns.length
    )
    rows.push(heading(title), ...lines, total([`From ${title.toLowerCase()}`, ...totals]))
  }
  rows.push(
    heading("Bank and cash"),
    row(["At the start", ...openings]),
    row(["Change", ...changes]),
    total(["At the end", ...openings.map((amount, index) => amount + changes[index])])
  )
  return {
    tables: [
      {
        title: "Cash flow",
        columns: [column("Account"), ...columns.map(({ label }) => money(label))],
        rows,
      },
    ],
    notes: ["Money in is positive and money out is negative."],
  }
}

export const generalLedger: RunReport = async (workspace, { period }) => {
  type Line = Account & { opening: number; debit: number; credit: number }
  const yearStart = startOfFinancialYear(period.from)
  const lines = await select<Line>(
    workspace,
    sql`select a.id, a.code, a.name, a.type, a.system_key as "systemKey",
          coalesce(sum(l.debit - l.credit) filter (where l.date < ${period.from}
            and (a.type not in ('income', 'expense') or l.date >= ${yearStart})), 0)::text as opening,
          coalesce(sum(l.debit) filter (where l.date >= ${period.from}), 0)::text as debit,
          coalesce(sum(l.credit) filter (where l.date >= ${period.from}), 0)::text as credit
        from accounts a join ledger_days l on l.org_id = a.org_id and l.account_id = a.id
        where a.org_id = ${workspace.access.organisation.id} and l.date <= ${period.to}
        group by a.id order by a.code`,
    ["opening", "debit", "credit"]
  )
  // Profit of earlier years moves to the owners at the start of each April.
  const [earlier] = await select<{ net: number }>(
    workspace,
    sql`select coalesce(sum(l.debit - l.credit), 0)::text as net
        from ledger_days l join accounts a on a.id = l.account_id
        where l.org_id = ${workspace.access.organisation.id} and l.date < ${yearStart}
          and a.type in ('income', 'expense')`,
    ["net"]
  )
  const [kept] = await select<Account>(
    workspace,
    sql`select id, code, name, type, system_key as "systemKey" from accounts
        where org_id = ${workspace.access.organisation.id} and system_key = 'retained_earnings'`,
    []
  )
  const known = lines.find((line) => line.id === kept.id)
  if (known) known.opening += earlier.net
  else if (earlier.net !== 0)
    lines.push({ ...kept, opening: earlier.net, debit: 0, credit: 0 })
  const columns = [
    column("Code"),
    column("Account"),
    money("Opening"),
    money("Debit"),
    money("Credit"),
    money("Closing"),
  ]
  const rows = lines
    .filter((line) => line.opening !== 0 || line.debit !== 0 || line.credit !== 0)
    .sort((a, b) => a.code.localeCompare(b.code))
    .map((line) =>
      row(
        [
          line.code,
          line.name,
          line.opening,
          line.debit,
          line.credit,
          line.opening + line.debit - line.credit,
        ],
        statementLink(line.id, period)
      )
    )
  const notes = [
    "Opening and closing are debits less credits, so a credit balance is negative.",
  ]
  // Years that begin inside the period start again at zero, which one line cannot show.
  if (startOfFinancialYear(period.to) !== yearStart)
    notes.push(
      "This period crosses 1 April. Income and expenses are added up over both years."
    )
  return listReport("General ledger", columns, rows, [2, 3, 4, 5], notes)
}

export const dayBook: RunReport = async (workspace, { period }) => {
  type Line = {
    entry: string
    date: IsoDate
    number: string
    memo: string
    account: string
    branch: string
    debit: number
    credit: number
  }
  // One row more than fits tells the reader that something is missing.
  const lines = await select<Line>(
    workspace,
    sql`select e.id as entry, e.date::text as date, e.number, e.memo, a.name as account, b.name as branch,
          l.debit::text as debit, l.credit::text as credit
        from journal_entries e
        join journal_lines l on l.entry_id = e.id
        join accounts a on a.id = l.account_id
        join branches b on b.id = l.branch_id
        where e.org_id = ${workspace.access.organisation.id} and e.date between ${period.from} and ${period.to}
        order by e.date, e.id, l.line_number limit 5001`,
    ["debit", "credit"]
  )
  const columns = [
    column("Date", "date"),
    column("Number"),
    column("What for"),
    column("Account"),
    column("Branch"),
    money("Debit"),
    money("Credit"),
  ]
  const rows = lines.map((line, index) => {
    const isFirst = lines[index - 1]?.entry !== line.entry
    return row([
      isFirst ? line.date : null,
      isFirst ? line.number : null,
      isFirst ? line.memo : null,
      line.account,
      line.branch,
      line.debit || null,
      line.credit || null,
    ])
  })
  // A total under a list that was cut short would be wrong.
  if (lines.length > 5000)
    return { tables: [{ title: "Day book", columns, rows }], notes: [] }
  return listReport("Day book", columns, rows, [5, 6])
}

/** Budgets are kept by month, so a month that the period only touches counts in full. */
export const budget: RunReport = async (workspace, { period }) => {
  const orgId = workspace.access.organisation.id
  const [{ accounts, sums }, planned] = [
    await sumByAccount(workspace, [{ label: "Actual", period, branchId: null }]),
    await select<{ account: string; amount: number }>(
      workspace,
      sql`select account_id as account, sum(amount)::text as amount from budgets
          where org_id = ${orgId} and month between ${period.from.slice(0, 7)} and ${period.to.slice(0, 7)}
          group by 1`,
      ["amount"]
    ),
  ]
  const budgetOf = new Map(planned.map((line) => [line.account, line.amount]))
  const rows: ReportRow[] = []

  function section(title: string, type: AccountType, sign: 1 | -1) {
    const lines = accounts
      .filter((account) => account.type === type)
      .map((account) => ({
        account,
        meant: budgetOf.get(account.id) ?? 0,
        actual: sign * (sums[0].get(account.id) ?? 0),
      }))
      .filter((line) => line.meant !== 0 || line.actual !== 0)
    rows.push(heading(title))
    for (const { account, meant, actual } of lines)
      rows.push(
        row(
          [account.name, meant, actual, meant - actual, shareUsed(actual, meant)],
          statementLink(account.id, period)
        )
      )
    const meant = lines.reduce((sum, line) => sum + line.meant, 0)
    const actual = lines.reduce((sum, line) => sum + line.actual, 0)
    rows.push(
      total([
        `Total ${title.toLowerCase()}`,
        meant,
        actual,
        meant - actual,
        shareUsed(actual, meant),
      ])
    )
  }

  section("Income", "income", -1)
  section("Expenses", "expense", 1)
  return {
    tables: [
      {
        title: "Budget against actual",
        columns: [
          column("Account"),
          money("Budget"),
          money("Actual"),
          money("Left"),
          column("Reached"),
        ],
        rows,
      },
    ],
    notes: [
      "A month counts in full when the period touches it. Set budgets under Accounting.",
    ],
  }
}

const shareUsed = (actual: number, meant: number) =>
  meant === 0 ? "" : `${Math.round((actual / meant) * 100)}%`
