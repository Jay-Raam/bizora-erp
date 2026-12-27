import "server-only"
import { sql } from "drizzle-orm"
import type { AccountType, CashFlow } from "../../db/schema"
import { AppError, notFound } from "../../errors"
import { startOfFinancialYear, type IsoDate } from "@/shared/dates"
import { sum, type Paise } from "@/shared/money"
import type { Workspace } from "../access/workspace"

export type AccountBalance = {
  id: string
  code: string
  name: string
  type: AccountType
  description: string
  systemKey: string | null
  /** A bank or cash account. */
  holdsMoney: boolean
  cashFlow: CashFlow
  closed: boolean
  /** Debits minus credits. */
  net: Paise
}

/**
 * Every account with its balance on a day, for the branches in view. Income and expenses start
 * again each financial year. What was earned in earlier years counts as profit kept.
 */
export async function listBalances(
  { tx, access }: Workspace,
  asOf: IsoDate
): Promise<AccountBalance[]> {
  const yearStart = startOfFinancialYear(asOf)
  const { rows } = await tx.execute<Omit<AccountBalance, "net"> & { net: string }>(sql`
    with movements as (
      select account_id, date < ${yearStart} as earlier, sum(debit) - sum(credit) as net
      from ledger_days
      where org_id = ${access.organisation.id} and date <= ${asOf}
      group by 1, 2
    ), placed as (
      select case when m.earlier and a.type in ('income', 'expense')
               then (select id from accounts where org_id = a.org_id and system_key = 'retained_earnings')
               else a.id end as account_id, m.net
      from movements m join accounts a on a.id = m.account_id
    )
    select a.id, a.code, a.name, a.type, a.description, a.system_key as "systemKey", a.holds_money as "holdsMoney", a.cash_flow as "cashFlow",
           a.closed_at is not null as closed, coalesce(sum(p.net), 0)::text as net
    from accounts a left join placed p on p.account_id = a.id
    where a.org_id = ${access.organisation.id}
    group by a.id order by a.code`)
  return rows.map((row) => ({ ...row, net: toSafeNumber(row.net) }))
}

export async function trialBalance(workspace: Workspace, asOf: IsoDate) {
  const rows = (await listBalances(workspace, asOf))
    .filter((account) => account.net !== 0)
    .map(({ id, code, name, type, net }) => ({
      id,
      code,
      name,
      type,
      debit: Math.max(net, 0),
      credit: Math.max(-net, 0),
    }))
  return {
    asOf,
    rows,
    debit: sum(rows.map((row) => row.debit)),
    credit: sum(rows.map((row) => row.credit)),
  }
}

const PAGE = 50

export type StatementRequest = {
  accountId: string
  from: IsoDate
  to: IsoDate
  after?: string | null
}

type StatementRow = {
  id: string
  date: IsoDate
  number: string
  memo: string
  note: string
  branch: string
  journalId: string | null
  debit: string
  credit: string
  balance: string
}

/** Everything posted to one account between two days, with the balance after each line. */
export async function accountStatement(workspace: Workspace, request: StatementRequest) {
  const { tx, access } = workspace
  const { accountId, from, to } = request
  if (from > to)
    throw new AppError("INVALID", "The first day must not be after the last.", "from")
  const account = (await listBalances(workspace, to)).find(
    (entry) => entry.id === accountId
  )
  if (!account) throw notFound("The account")

  // Income and expenses start at zero each financial year.
  const startsYearly = account.type === "income" || account.type === "expense"
  const countFrom = startsYearly ? startOfFinancialYear(from) : "0001-01-01"
  const orgId = access.organisation.id
  const { rows: totals } = await tx.execute<{ opening: string; closing: string }>(sql`
    select coalesce(sum(debit - credit) filter (where date < ${from}), 0)::text as opening,
           coalesce(sum(debit - credit), 0)::text as closing
    from ledger_days
    where org_id = ${orgId} and account_id = ${accountId} and date between ${countFrom} and ${to}`)

  const [afterDate, afterEntry, afterLine] = request.after?.split("|") ?? []
  if (request.after && !/^\d{4}-\d\d-\d\d\|[0-9a-f-]{36}\|\d{1,4}$/.test(request.after)) {
    throw new AppError(
      "INVALID",
      "This page link is out of date. Go back to the first page."
    )
  }
  const { rows } = await tx.execute<StatementRow>(sql`
    select l.*, l.date::text as date, e.number, e.memo, b.name as branch,
           case when e.source_type = 'journal' then e.source_id end as "journalId"
    from (
      select entry_id, line_number, branch_id, date, note, debit, credit,
             entry_id || '|' || line_number as id,
             ${totals[0].opening}::bigint
               + sum(debit - credit) over (order by date, entry_id, line_number) as balance
      from journal_lines
      where org_id = ${orgId} and account_id = ${accountId} and date between ${from} and ${to}
    ) l
    join journal_entries e on e.id = l.entry_id
    join branches b on b.id = l.branch_id
    where ${request.after ? sql`(l.date, l.entry_id, l.line_number) > (${afterDate}::date, ${afterEntry}::uuid, ${afterLine}::int)` : sql`true`}
    order by l.date, l.entry_id, l.line_number limit ${PAGE + 1}`)

  const page = rows.slice(0, PAGE)
  const last = page.at(-1)
  return {
    account,
    opening: toSafeNumber(totals[0].opening),
    closing: toSafeNumber(totals[0].closing),
    rows: page.map((row) => ({
      ...row,
      debit: toSafeNumber(row.debit),
      credit: toSafeNumber(row.credit),
      balance: toSafeNumber(row.balance),
    })),
    nextCursor: rows.length > PAGE && last ? `${last.date}|${last.id}` : null,
  }
}

/** PostgreSQL adds without limit. Stops rather than show a total that JavaScript cannot hold exactly. */
export function toSafeNumber(value: string): number {
  const number = Number(value)
  if (!Number.isSafeInteger(number)) throw new Error("A total is too large to be exact")
  return number
}
