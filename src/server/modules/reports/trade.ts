import "server-only"
import { and, eq, inArray, sql, type SQL } from "drizzle-orm"
import { formatDate, todayInIndia, type IsoDate } from "@/shared/dates"
import { shareOf, type Paise } from "@/shared/money"
import {
  DOCUMENT_KINDS,
  PARTY,
  type DocumentKind,
  type Side,
} from "@/shared/trade/document-kinds"
import { documentLines } from "../../db/schema"
import { AppError, notFound } from "../../errors"
import { showsCost, type Workspace } from "../access/workspace"
import { leftOnOrders } from "../documents/parts"
import { column, listReport, money, row, select, total, type RunReport } from "./figures"

/**
 * Sales and purchases are read through the ledger entries of their documents. A document that
 * was cancelled in a later month then counts in its own month and comes off in that later one,
 * exactly as in the books, so these reports always add up to the profit and loss.
 */
function events(side: Side): SQL {
  const [plus, minus] =
    side === "sales" ? ["invoice", "creditNote"] : ["bill", "debitNote"]
  return sql`(
    select e.org_id, e.date, d.id, d.kind, d.contact_id, d.created_by, d.taxable, d.returns_stock,
      d.cgst + d.sgst + d.igst as tax, d.total,
      case when e.source_type in (${plus}, ${`${minus}.cancelled`}) then 1 else -1 end as sign
    from journal_entries e join documents d on d.org_id = e.org_id and d.id = e.source_id
      -- The entries of a version that was edited away are left out, with their reversals.
      and (e.id = d.entry_id or e.reverses_id = d.entry_id)
    where e.source_type in (${plus}, ${minus}, ${`${plus}.cancelled`}, ${`${minus}.cancelled`})
  )`
}

const orgOf = (workspace: Workspace) => workspace.access.organisation.id

type Totals = { id: string; name: string; count: number; taxable: number; tax: number }

function byParty(side: Side, by: "contact" | "person"): RunReport {
  return async (workspace, { period }) => {
    const [table, key] =
      by === "contact"
        ? [sql`contacts`, sql`v.contact_id`]
        : [sql`users`, sql`v.created_by`]
    const rows = await select<Totals>(
      workspace,
      sql`select ${key} as id, coalesce(p.name, 'Someone who left') as name, count(distinct v.id) filter (where v.kind in ('invoice', 'bill'))::int as count,
            sum(v.sign * v.taxable)::text as taxable, sum(v.sign * v.tax)::text as tax
          from ${events(side)} v left join ${table} p on p.id = ${key}
          where v.org_id = ${orgOf(workspace)} and v.date between ${period.from} and ${period.to}
          group by ${key}, p.name order by sum(v.sign * v.taxable) desc, 2`,
      ["taxable", "tax"]
    )
    const isSale = side === "sales"
    const title =
      by === "person"
        ? "Sales by person"
        : isSale
          ? "Sales by customer"
          : "Purchases by vendor"
    return listReport(
      title,
      [
        column(by === "person" ? "Person" : PARTY[side].one),
        column(isSale ? "Invoices" : "Bills", "count"),
        money("Before tax"),
        money("GST"),
        money("With tax"),
      ],
      rows.map((entry) =>
        row(
          [entry.name, entry.count, entry.taxable, entry.tax, entry.taxable + entry.tax],
          by === "contact" ? `${PARTY[side].path}/${entry.id}` : null
        )
      ),
      [1, 2, 3, 4]
    )
  }
}

export const salesByCustomer = byParty("sales", "contact")
export const salesByPerson = byParty("sales", "person")
export const purchasesByVendor = byParty("purchases", "contact")

type ItemTotals = {
  id: string | null
  name: string
  unit: string | null
  quantity: number
  taxable: number
  cost: number
}

function byItem(side: Side): RunReport {
  return async (workspace, { period }) => {
    // A credit note without returned goods lowers the sale, but nothing came back to the shelf.
    const rows = await select<ItemTotals>(
      workspace,
      sql`select t.item_id as id, coalesce(i.name, 'Other: ' || t.description) as name, i.unit,
            sum(t.quantity)::text as quantity, sum(t.taxable)::text as taxable, sum(t.cost)::text as cost
          from traded_items(${side}, ${period.from}, ${period.to}) t
          left join items i on i.id = t.item_id
          group by 1, 2, 3 order by sum(t.taxable) desc, 2`,
      ["quantity", "taxable", "cost"]
    )
    const link = (entry: ItemTotals) => (entry.id ? `/stock/items/${entry.id}` : null)
    if (side === "purchases") {
      return listReport(
        "Purchases by item",
        [
          column("Item"),
          column("Quantity", "quantity"),
          column("Unit"),
          money("Before tax"),
          money("Average rate"),
        ],
        rows.map((entry) =>
          row(
            [
              entry.name,
              entry.quantity,
              entry.unit,
              entry.taxable,
              entry.quantity > 0
                ? Math.round((entry.taxable * 1000) / entry.quantity)
                : null,
            ],
            link(entry)
          )
        ),
        [3]
      )
    }
    const costs = showsCost(workspace)
    const margin = (taxable: number, cost: number) =>
      taxable > 0 ? Math.round(((taxable - cost) * 10_000) / taxable) : null
    const report = listReport(
      "Sales by item",
      [
        column("Item"),
        column("Quantity", "quantity"),
        column("Unit"),
        money("Before tax"),
        ...(costs ? [money("Cost"), money("Margin"), column("Margin %", "percent")] : []),
      ],
      rows.map((entry) =>
        row(
          [
            entry.name,
            entry.quantity,
            entry.unit,
            entry.taxable,
            ...(costs
              ? [
                  entry.cost,
                  entry.taxable - entry.cost,
                  margin(entry.taxable, entry.cost),
                ]
              : []),
          ],
          link(entry)
        )
      ),
      costs ? [3, 4, 5] : [3],
      costs ? ["Services and items that are not counted in stock have no cost here."] : []
    )
    const last = report.tables[0].rows.at(-1)
    if (costs && last)
      last.cells[6] = margin(Number(last.cells[3]), Number(last.cells[4]))
    return report
  }
}

export const salesByItem = byItem("sales")
export const purchasesByItem = byItem("purchases")

type Ageing = {
  id: string
  name: string
  notDue: number
  upTo30: number
  upTo60: number
  upTo90: number
  over90: number
  unused: number
}

function ageing(side: Side): RunReport {
  return async (workspace) => {
    const today = todayInIndia()
    const [kind, note, payment] =
      side === "sales"
        ? ["invoice", "creditNote", "received"]
        : ["bill", "debitNote", "paid"]
    const late = (from: number, to: number | null) => sql`coalesce(sum(o.amount) filter (
      where o.kind = ${kind} and ${today}::date - o.due_date >= ${from}
        and ${to === null ? sql`true` : sql`${today}::date - o.due_date <= ${to}`}), 0)::text`
    const orgId = orgOf(workspace)
    const rows = await select<Ageing>(
      workspace,
      sql`with o as (
            select contact_id, kind, due_date, total - settled as amount from documents
            where org_id = ${orgId} and status = 'open' and kind in (${kind}, ${note}) and settled < total
            union all
            select contact_id, 'advance', date, amount - used from payments
            where org_id = ${orgId} and status = 'posted' and kind = ${payment} and used < amount
          )
          select c.id, c.name,
            coalesce(sum(o.amount) filter (where o.kind = ${kind} and o.due_date >= ${today}), 0)::text as "notDue",
            ${late(1, 30)} as "upTo30", ${late(31, 60)} as "upTo60", ${late(61, 90)} as "upTo90",
            ${late(91, null)} as "over90",
            -coalesce(sum(o.amount) filter (where o.kind <> ${kind}), 0)::bigint as unused
          from o join contacts c on c.id = o.contact_id group by c.id, c.name order by c.name`,
      ["notDue", "upTo30", "upTo60", "upTo90", "over90", "unused"]
    )
    return listReport(
      side === "sales" ? "Receivables ageing" : "Payables ageing",
      [
        column(PARTY[side].one),
        money("Not due yet"),
        money("1 to 30 days late"),
        money("31 to 60"),
        money("61 to 90"),
        money("Over 90"),
        money("Advances and notes"),
        money("Total"),
      ],
      rows.map(({ id, name, ...amounts }) => {
        const cells = [
          amounts.notDue,
          amounts.upTo30,
          amounts.upTo60,
          amounts.upTo90,
          amounts.over90,
          amounts.unused,
        ]
        return row(
          [name, ...cells, cells.reduce((sum, amount) => sum + amount, 0)],
          `${PARTY[side].path}/${id}`
        )
      }),
      [1, 2, 3, 4, 5, 6, 7],
      [`As of ${formatDate(today)}.`]
    )
  }
}

export const receivablesAgeing = ageing("sales")
export const payablesAgeing = ageing("purchases")

type StatementLine = {
  date: IsoDate
  type: string
  id: string
  number: string
  reference: string
  amount: number
}

/** Goes to the customer too, so a debt that was given up is not called so. */
const WITHOUT_MONEY: Record<string, string> = {
  tdsDeducted: "TDS held back",
  badDebtDeducted: "Adjustment",
}

function statement(side: Side): RunReport {
  return async (workspace, { period, contactId }) => {
    if (!contactId)
      throw new AppError(
        "INVALID",
        `Choose a ${PARTY[side].one.toLowerCase()}.`,
        "contactId"
      )
    const orgId = orgOf(workspace)
    const [contact] = await select<{ name: string }>(
      workspace,
      sql`select name from contacts where org_id = ${orgId} and id = ${contactId}`,
      []
    )
    if (!contact) throw notFound(`The ${PARTY[side].one.toLowerCase()}`)
    const [payment, source, path] =
      side === "sales"
        ? ["received", "receipt", "/sales/receipts"]
        : ["paid", "payment", "/purchases/payments"]
    const lines = await select<StatementLine>(
      workspace,
      sql`select v.date::text as date, d.kind || case when (v.sign = 1) = (d.kind in ('invoice', 'bill'))
              then '' else '.cancelled' end as type, d.id, d.number, d.reference, (v.sign * v.total)::text as amount
          from ${events(side)} v join documents d on d.id = v.id
          where v.org_id = ${orgId} and v.contact_id = ${contactId} and v.date <= ${period.to}
          union all
          -- Held back as tax, so the vendor is not owed it.
          select v.date::text, case when v.sign = 1 then 'tds' else 'tds.cancelled' end, d.id, d.number, d.reference,
            (-v.sign * d.tds)::text
          from ${events(side)} v join documents d on d.id = v.id
          where v.org_id = ${orgId} and v.contact_id = ${contactId} and v.date <= ${period.to}
            and d.kind = 'bill' and d.tds > 0
          union all
          select e.date::text, e.source_type, p.id, p.number, p.reference,
            (case when e.source_type = ${source} then -p.amount else p.amount end)::text
          from journal_entries e join payments p on p.org_id = e.org_id and p.id = e.source_id
          where e.org_id = ${orgId} and p.contact_id = ${contactId} and p.kind = ${payment}
            and e.source_type in (${source}, ${`${source}.cancelled`}) and e.date <= ${period.to}
          union all
          -- An advance that was given back counts against the balance again.
          select e.date::text, e.source_type, p.id, p.number, p.reference,
            (case when e.source_type = 'refund' then r.amount else -r.amount end)::text
          from journal_entries e join refunds r on r.org_id = e.org_id and r.id = e.source_id
          join payments p on p.org_id = r.org_id and p.id = r.payment_id
          where e.org_id = ${orgId} and p.contact_id = ${contactId} and p.kind = ${payment}
            and e.source_type in ('refund', 'refund.cancelled') and e.date <= ${period.to}
          union all
          -- Settled without money: tax that they held back, or a debt that was given up.
          select e.date::text, x.kind || 'Deducted' || case when e.source_type = 'deduction' then '' else '.cancelled' end,
            d.id, d.number, d.reference,
            (case when e.source_type = 'deduction' then -x.amount else x.amount end)::text
          from journal_entries e join deductions x on x.org_id = e.org_id and x.id = e.source_id
          join documents d on d.id = x.document_id
          where ${side === "sales"} and e.org_id = ${orgId} and d.contact_id = ${contactId}
            and e.source_type in ('deduction', 'deduction.cancelled') and e.date <= ${period.to}
          order by 1, 4`,
      ["amount"]
    )
    let balance = lines
      .filter((line) => line.date < period.from)
      .reduce((sum, line) => sum + line.amount, 0)
    const rows = [row([period.from, "Opening balance", null, null, null, null, balance])]
    for (const line of lines.filter((entry) => entry.date >= period.from)) {
      balance += line.amount
      const [kind, cancelled] = line.type.split(".")
      const isRefund = kind === "refund"
      const isPayment = kind === source || isRefund
      const settledBy = WITHOUT_MONEY[kind]
      const document =
        kind === "tds" ? "bill" : settledBy ? "invoice" : (kind as DocumentKind)
      const label = isRefund
        ? "Advance refunded"
        : kind === "tds"
          ? "TDS held back"
          : settledBy
            ? settledBy
            : isPayment
              ? side === "sales"
                ? "Received"
                : "Paid"
              : DOCUMENT_KINDS[document].label
      rows.push(
        row(
          [
            line.date,
            cancelled ? `${label}, cancelled` : label,
            line.number,
            line.reference,
            line.amount > 0 ? line.amount : null,
            line.amount < 0 ? -line.amount : null,
            balance,
          ],
          isPayment
            ? `${path}?open=${line.id}`
            : `${DOCUMENT_KINDS[document].path}/${line.id}`
        )
      )
    }
    rows.push(total([period.to, "Closing balance", null, null, null, null, balance]))
    return {
      tables: [
        {
          title: `Statement for ${contact.name}`,
          columns: [
            column("Date", "date"),
            column("What"),
            column("Number"),
            column("Reference"),
            money(side === "sales" ? "Charged" : "Billed"),
            money(side === "sales" ? "Paid or credited" : "Paid or taken back"),
            money(side === "sales" ? "They owe" : "We owe"),
          ],
          rows,
        },
      ],
      notes: [],
    }
  }
}

export const customerStatement = statement("sales")
export const vendorStatement = statement("purchases")

/** Tax that customers held back, to compare with what the income tax portal knows of it. */
export const customerTds: RunReport = async (workspace, { period }) => {
  const rows = await select<{
    id: string
    customer: string
    gstin: string | null
    number: string
    invoiced: IsoDate
    date: IsoDate
    taxable: number
    amount: number
  }>(
    workspace,
    sql`select d.id, c.name as customer, c.gstin, d.number, d.date::text as invoiced, x.date::text as date,
          d.taxable::text as taxable, x.amount::text as amount
        from deductions x join documents d on d.id = x.document_id join contacts c on c.id = d.contact_id
        where x.org_id = ${orgOf(workspace)} and x.kind = 'tds' and x.cancelled_at is null
          and x.date between ${period.from} and ${period.to}
        order by c.name, x.date, x.id`,
    ["taxable", "amount"]
  )
  return listReport(
    "TDS held back by customers",
    [
      column("Customer"),
      column("PAN"),
      column("Invoice"),
      column("Invoice date", "date"),
      column("Held back on", "date"),
      money("Before tax"),
      money("TDS"),
    ],
    rows.map((one) =>
      row(
        [
          one.customer,
          // The ten characters after the state are the PAN.
          one.gstin?.slice(2, 12) ?? null,
          one.number,
          one.invoiced,
          one.date,
          one.taxable,
          one.amount,
        ],
        `${DOCUMENT_KINDS.invoice.path}/${one.id}`
      )
    ),
    [6],
    [
      "Compare this with the tax credit statement on the income tax portal. Ask the customer for the certificate of each quarter.",
    ]
  )
}

/** What was ordered and did not come, or go out, yet. */
const openOrdersOf =
  (kind: "purchaseOrder" | "salesOrder"): RunReport =>
  async (workspace) => {
    const today = todayInIndia()
    const isSale = kind === "salesOrder"
    const rows = await select<{
      id: string
      number: string
      party: string
      branch: string
      date: IsoDate
      due: IsoDate
      total: number
    }>(
      workspace,
      sql`select d.id, d.number, c.name as party, b.name as branch, d.date::text as date,
          d.due_date::text as due, d.total::text as total
        from documents d join contacts c on c.id = d.contact_id join branches b on b.id = d.branch_id
        where d.org_id = ${orgOf(workspace)} and d.kind = ${kind} and d.status = 'open'
        order by d.due_date, d.id`,
      ["total"]
    )
    const open = await openValues(
      workspace,
      rows.map((order) => order.id)
    )
    return listReport(
      isSale ? "Open sales orders" : "Open purchase orders",
      [
        column("Number"),
        column(isSale ? "Customer" : "Vendor"),
        column("Branch"),
        column("Ordered", "date"),
        column("Wanted by", "date"),
        column("Late"),
        money("Total"),
        money(isSale ? "Still to send" : "Still to come"),
      ],
      rows.map((order) =>
        row(
          [
            order.number,
            order.party,
            order.branch,
            order.date,
            order.due,
            order.due < today ? "Late" : null,
            order.total,
            open.get(order.id) ?? 0,
          ],
          `${DOCUMENT_KINDS[kind].path}/${order.id}`
        )
      ),
      [6, 7]
    )
  }

export const openOrders = openOrdersOf("purchaseOrder")
export const openSalesOrders = openOrdersOf("salesOrder")

/** What the goods that are still open are worth, with their tax. */
async function openValues(
  workspace: Workspace,
  ids: string[]
): Promise<Map<string, Paise>> {
  const values = new Map<string, Paise>()
  if (ids.length === 0) return values
  const left = await leftOnOrders(workspace, ids, true)
  const lines = await workspace.tx
    .select({
      id: documentLines.id,
      orderId: documentLines.documentId,
      quantity: documentLines.quantity,
      amount:
        sql<number>`(${documentLines.taxable} + ${documentLines.cgst} + ${documentLines.sgst} + ${documentLines.igst})::bigint`.mapWith(
          Number
        ),
    })
    .from(documentLines)
    .where(
      and(
        eq(documentLines.orgId, orgOf(workspace)),
        inArray(documentLines.documentId, ids)
      )
    )
  for (const { id, orderId, quantity, amount } of lines)
    values.set(
      orderId,
      (values.get(orderId) ?? 0) + shareOf(amount, left.get(id)?.quantity ?? 0, quantity)
    )
  return values
}
