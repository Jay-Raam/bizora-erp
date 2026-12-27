import "server-only"
import { sql } from "drizzle-orm"
import {
  addDays,
  daysBetween,
  formatDate,
  todayInIndia,
  type IsoDate,
} from "@/shared/dates"
import { showsCost } from "../access/workspace"
import { column, listReport, money, row, select, type RunReport } from "./figures"

const link = (id: string) => `/stock/items/${id}`

export const stockSummary: RunReport = async (workspace, { period }) => {
  type Line = {
    id: string
    name: string
    unit: string
    opening: number
    came: number
    went: number
    openingValue: number
    value: number
  }
  const lines = await select<Line>(
    workspace,
    sql`select i.id, i.name, i.unit,
          coalesce(sum(m.quantity) filter (where m.date < ${period.from}), 0)::text as opening,
          coalesce(sum(m.quantity) filter (where m.date >= ${period.from} and m.quantity > 0), 0)::text as came,
          coalesce(-sum(m.quantity) filter (where m.date >= ${period.from} and m.quantity < 0), 0)::text as went,
          coalesce(sum(m.value) filter (where m.date < ${period.from}), 0)::text as "openingValue",
          sum(m.value)::text as value
        from stock_movements m join items i on i.id = m.item_id
        where m.org_id = ${workspace.access.organisation.id} and m.date <= ${period.to}
        group by i.id order by i.name`,
    ["opening", "came", "went", "openingValue", "value"]
  )
  const costs = showsCost(workspace)
  return listReport(
    "Stock summary and value",
    [
      column("Item"),
      column("Unit"),
      column("At the start", "quantity"),
      column("Came", "quantity"),
      column("Went", "quantity"),
      column("At the end", "quantity"),
      ...(costs ? [money("Value at the start"), money("Value at the end")] : []),
    ],
    lines.map((line) =>
      row(
        [
          line.name,
          line.unit,
          line.opening,
          line.came,
          line.went,
          line.opening + line.came - line.went,
          ...(costs ? [line.openingValue, line.value] : []),
        ],
        link(line.id)
      )
    ),
    costs ? [6, 7] : [],
    costs
      ? [
          "Goods are valued at the average cost of their branch. The end value is the Inventory account.",
        ]
      : []
  )
}

export const reorder: RunReport = async (workspace) => {
  const lines = await select<{
    id: string
    name: string
    unit: string
    stock: number
    level: number
  }>(
    workspace,
    sql`select i.id, i.name, i.unit, coalesce(sum(s.quantity), 0)::text as stock, i.reorder_level::text as level
        from items i left join branch_stock s on s.item_id = i.id
        where i.org_id = ${workspace.access.organisation.id} and i.closed_at is null
          and i.tracks_stock and i.reorder_level > 0
        group by i.id having coalesce(sum(s.quantity), 0) <= i.reorder_level order by i.name`,
    ["stock", "level"]
  )
  const report = listReport(
    "Order again",
    [
      column("Item"),
      column("Unit"),
      column("In stock", "quantity"),
      column("Order again at", "quantity"),
      column("Short by", "quantity"),
    ],
    lines.map((line) =>
      row(
        [line.name, line.unit, line.stock, line.level, line.level - line.stock],
        link(line.id)
      )
    ),
    []
  )
  // Metres and pieces cannot be added up.
  report.tables[0].rows.pop()
  return report
}

const SLOW_DAYS = 60

export const slowMoving: RunReport = async (workspace) => {
  const today = todayInIndia()
  const orgId = workspace.access.organisation.id
  const lines = await select<{
    id: string
    name: string
    unit: string
    stock: number
    value: number
    sold: IsoDate | null
  }>(
    workspace,
    sql`select i.id, i.name, i.unit, s.stock::text as stock, s.value::text as value, m.sold::text as sold
        from (select item_id, sum(quantity) as stock, sum(value) as value from branch_stock
              where org_id = ${orgId} group by 1 having sum(quantity) > 0) s
        join items i on i.id = s.item_id
        left join (select item_id, max(date) as sold from stock_movements
              where org_id = ${orgId} and source_type = 'invoice' and quantity < 0 group by 1) m on m.item_id = i.id
        left join (select item_id, min(date) as came from stock_movements
              where org_id = ${orgId} group by 1) f on f.item_id = i.id
        where coalesce(m.sold, f.came) <= ${addDays(today, -SLOW_DAYS)}
        order by coalesce(m.sold, f.came), i.name`,
    ["stock", "value"]
  )
  const costs = showsCost(workspace)
  return listReport(
    "Slow-moving stock",
    [
      column("Item"),
      column("Unit"),
      column("In stock", "quantity"),
      column("Last sold", "date"),
      column("Days since", "count"),
      ...(costs ? [money("Value")] : []),
    ],
    lines.map((line) =>
      row(
        [
          line.name,
          line.unit,
          line.stock,
          line.sold,
          line.sold && daysBetween(line.sold, today),
          ...(costs ? [line.value] : []),
        ],
        link(line.id)
      )
    ),
    costs ? [5] : [],
    [`As of ${formatDate(today)}. An empty date means it was never sold.`]
  )
}
