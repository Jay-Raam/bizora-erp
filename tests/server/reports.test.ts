import { beforeAll, describe, expect, it } from "vitest"
import {
  addDays,
  addMonths,
  endOfMonth,
  startOfFinancialYear,
  startOfMonth,
} from "@/shared/dates"
import { ALL_REPORTS, reportEntry, type ReportId } from "@/shared/reports/catalog"
import type { Report } from "@/shared/reports/report"
import { createOrganisation, join, superuser, TODAY, type Person } from "./browser"
import {
  ADJUST,
  CANCEL,
  itemValues,
  lineOf,
  NOTE,
  openShop,
  PAY,
  SAVE_ITEM,
  SEND,
  type Shop,
} from "./trade"

const FIELDS = `tables { title columns { label type } rows { kind cells link } } notes shortened`
const REPORT = `query($at: PlaceInput!, $request: ReportInput!) { report(at: $at, request: $request) { ${FIELDS} } }`
const EXPORT = `mutation($at: PlaceInput!, $request: ReportInput!, $format: ExportFormat!) { exportReport(at: $at, request: $request, format: $format) { ${FIELDS} } }`

const YEAR = { from: "2000-01-01", to: addDays(TODAY, 40) }
const lastMonth = startOfMonth(addMonths(TODAY, -1))

let shop: Shop
beforeAll(async () => {
  shop = await openShop()
  const { owner, at, known, place } = shop
  const item = await owner.browser.do<string>(SAVE_ITEM, {
    at,
    values: itemValues("REP"),
  })
  const old = { date: lastMonth, dueDate: addDays(lastMonth, 10) }
  await shop.buy(item, 20, 100_000, old)
  await shop.buy(item, 5, 120_000, { branchId: place.branchId("madurai") })
  const sold = await shop.sell(item, 6, 200_000, old)
  // Sold last month and cancelled today: each month has to tell its own part.
  const cancelled = await shop.sell(item, 2, 210_000, old)
  await owner.browser.do(CANCEL, { at, id: cancelled.id })
  const [line] = (await shop.document(sold.id)).lines
  for (const returnsStock of [true, false])
    await owner.browser.do(NOTE, {
      at,
      sourceId: sold.id,
      values: {
        date: TODAY,
        reason: "Part",
        returnsStock,
        lines: [{ lineId: line.id, quantity: 1000 }],
      },
    })
  await owner.browser.do(PAY, {
    at,
    kind: "received",
    values: shop.payment(known.customer, 500_000, [
      { documentId: sold.id, amount: 300_000 },
    ]),
  })
  await owner.browser.do(ADJUST, {
    at,
    values: {
      branchId: place.branchId("chennai"),
      date: TODAY,
      reason: "Count",
      accountId: known.differences,
      lines: [{ itemId: item, quantity: -1000, unitCost: 0 }],
    },
  })
  const other = await shop.buy(item, 1, 90_000, { branchId: place.branchId("madurai") })
  await owner.browser.do(PAY, {
    at,
    kind: "paid",
    values: shop.payment(known.vendor, 94_500, [
      { documentId: other.id, amount: 94_500 },
    ]),
  })
  await owner.browser.do(SEND, {
    at,
    values: {
      fromBranchId: place.branchId("chennai"),
      toBranchId: place.branchId("bengaluru"),
      date: TODAY,
      notes: "",
      lines: [{ itemId: item, quantity: 1000 }],
    },
  })
})

const request = (id: ReportId, more: object = {}) => ({
  id,
  ...YEAR,
  view: "one",
  ...more,
})
const run = (
  id: ReportId,
  more: object = {},
  person = shop.owner,
  at: object = shop.at
) => person.browser.do<Report>(REPORT, { at, request: request(id, more) })
const find = (report: Report, name: string) =>
  report.tables[0].rows.find((row) => row.cells[0] === name)!.cells
const amounts = (report: Report, name: string) => find(report, name).slice(1) as number[]

async function ledger(key: string, from: string, to: string): Promise<number> {
  let net = 0
  await superuser(async (client) => {
    const { rows } = await client.query(
      `select coalesce(sum(l.debit - l.credit), 0)::text as net from journal_lines l
       join accounts a on a.id = l.account_id join organisations o on o.id = l.org_id
       where o.slug = $1 and a.system_key = $2 and l.date between $3 and $4`,
      [shop.place.slug, key, from, to]
    )
    net = Number(rows[0].net)
  })
  return net
}

describe("figures", () => {
  it("shows sales and purchases exactly as in the books, month by month", async () => {
    for (const from of [lastMonth, startOfMonth(TODAY)]) {
      const days = { from, to: endOfMonth(from) }
      const sales = -(await ledger("sales", days.from, days.to))
      for (const id of ["salesByCustomer", "salesByPerson"] as const)
        expect(amounts(await run(id, days), "Total")[1]).toBe(sales)
      const byItem = find(await run("salesByItem", days), "Total")
      expect(byItem[3]).toBe(sales)
      expect(byItem[4]).toBe(await ledger("cost_of_goods", days.from, days.to))
      expect(amounts(await run("profitAndLoss", days), "Total income")[0]).toBe(sales)
    }
  })

  it("adds the balance sheet up, for each branch and each comparison", async () => {
    for (const view of ["one", "branches", "previous", "lastYear"]) {
      const report = await run("balanceSheet", { from: TODAY, to: TODAY, view })
      expect(amounts(report, "Total assets")).toEqual(
        amounts(report, "Liabilities and equity")
      )
    }
    const side = await run("balanceSheet", { from: TODAY, to: TODAY, view: "branches" })
    const [total, ...branches] = [...amounts(side, "Total assets")].reverse()
    expect(branches).toHaveLength(3)
    expect(branches.reduce((sum, amount) => sum + amount, 0)).toBe(total)
  })

  it("carries the profit of the year into the balance sheet", async () => {
    const year = { from: startOfFinancialYear(TODAY), to: TODAY }
    const [profit] = amounts(await run("profitAndLoss", year), "Net profit")
    const sheet = await run("balanceSheet", { from: TODAY, to: TODAY })
    expect(amounts(sheet, "Profit this year")[0]).toBe(profit)
  })

  it("explains every rupee that moved in bank and cash", async () => {
    for (const view of ["one", "branches"]) {
      const report = await run("cashFlow", { view })
      const flows = report.tables[0].rows
        .filter((row) => row.kind === "total" && String(row.cells[0]).startsWith("From"))
        .map((row) => row.cells.slice(1) as number[])
      amounts(report, "Change").forEach((change, index) =>
        expect(flows.reduce((sum, flow) => sum + flow[index], 0)).toBe(change)
      )
    }
    const one = await run("cashFlow")
    expect(amounts(one, "At the end")[0]).toBe(await ledger("bank", YEAR.from, YEAR.to))
    // One branch paid for another. Over the whole organisation that is just a payment.
    expect(one.tables[0].rows.some((row) => row.cells[0] === "Between branches")).toBe(
      false
    )
  })

  it("closes the general ledger at zero", async () => {
    const report = await run("generalLedger", { from: startOfMonth(TODAY), to: TODAY })
    const total = find(report, "Total")
    expect(total[2]).toBe(0)
    expect(total[5]).toBe(0)
    expect(total[3]).toBe(total[4])
    const book = find(
      await run("dayBook", { from: startOfMonth(TODAY), to: TODAY }),
      "Total"
    )
    expect(book[5]).toBe(total[3])
  })

  it("matches ageing and statements with receivables and payables", async () => {
    const owed = await ledger("receivables", YEAR.from, YEAR.to)
    expect(find(await run("receivablesAgeing"), "Total")[7]).toBe(owed)
    expect(find(await run("payablesAgeing"), "Total")[7]).toBe(
      -(await ledger("payables", YEAR.from, YEAR.to))
    )
    const statement = await run("customerStatement", {
      contactId: shop.known.customer,
      from: TODAY,
    })
    expect(statement.tables[0].rows.at(-1)!.cells[6]).toBe(owed)
    expect(statement.tables[0].rows.length).toBeGreaterThan(3)
  })

  it("shows beside each customer and vendor what they owe, as the books say", async () => {
    const CONTACTS = `query($at: PlaceInput!, $side: Side!) { contacts(at: $at, side: $side, first: 100) { rows { id name owed } } }`
    const list = (side: string) =>
      shop.owner.browser
        .do<{ rows: { owed: number }[] }>(CONTACTS, { at: shop.at, side })
        .then(({ rows }) => rows.reduce((all, row) => all + row.owed, 0))
    const customers = await list("sales")
    expect(customers).toBe(await ledger("receivables", YEAR.from, YEAR.to))
    expect(customers).not.toBe(0)
    expect(await list("purchases")).toBe(-(await ledger("payables", YEAR.from, YEAR.to)))
  })

  it("values stock at what the Inventory account says", async () => {
    const report = find(await run("stockSummary"), "Total")
    expect(report[7]).toBe(await ledger("inventory", YEAR.from, YEAR.to))
  })
})

describe("who may see what", () => {
  it("runs every report for an owner, and none for a stranger", async () => {
    const stranger = (await createOrganisation("Stranger")).owner
    for (const id of ALL_REPORTS) {
      // Reports about days of work take some months at most.
      const period = reportEntry(id).usual === "month" ? { from: lastMonth } : {}
      const contact = reportEntry(id).contact
      const contactId =
        contact === "sales" ? shop.known.customer : contact ? shop.known.vendor : null
      expect((await run(id, { contactId, ...period })).tables.length, id).toBeGreaterThan(
        0
      )
      const reply = await stranger.browser.send(REPORT, {
        at: shop.at,
        request: request(id, { contactId, ...period }),
      })
      expect(reply.error?.code, id).toBe("NOT_FOUND")
    }
  })

  it("gives Sales the sales reports without costs, and nothing else", async () => {
    const person = await join(shop.place, "Sales", "chennai")
    const items = await run("salesByItem", {}, person)
    expect(items.tables[0].columns.map((column) => column.label)).not.toContain("Cost")
    for (const id of ["profitAndLoss", "purchasesByVendor", "payablesAgeing"] as const) {
      const reply = await person.browser.send(REPORT, {
        at: shop.at,
        request: request(id),
      })
      expect(reply.error?.code, id).toBe("NOT_ALLOWED")
    }
    const stock = await run("stockSummary", {}, person)
    expect(stock.tables[0].columns.some((column) => column.type === "money")).toBe(false)
    const file = await person.browser.send(EXPORT, {
      at: shop.at,
      request: request("salesByItem"),
      format: "CSV",
    })
    expect(file.error?.code).toBe("NOT_ALLOWED")
  })

  it("does not mix the rights of two branches", async () => {
    // Accounting in Madurai and sales in Chennai is not accounting in Chennai.
    const person = await join(shop.place, "Sales", "chennai")
    await shop.owner.browser.do(
      `mutation($at: PlaceInput!, $userId: ID!, $roleId: ID!, $branchId: ID) { giveRole(at: $at, userId: $userId, roleId: $roleId, branchId: $branchId) }`,
      {
        at: shop.at,
        userId: person.id,
        roleId: shop.place.roleId("Accountant"),
        branchId: shop.place.branchId("madurai"),
      }
    )
    const madurai = { ...shop.at, branch: "madurai" }
    expect((await run("generalLedger", {}, person)).tables).toEqual(
      (await run("generalLedger", {}, shop.owner, madurai)).tables
    )
    const chennai = await person.browser.send(REPORT, {
      at: { ...shop.at, branch: "chennai" },
      request: request("generalLedger"),
    })
    expect(chennai.error?.code).toBe("NOT_ALLOWED")
    // A file holds only the branches where exporting is allowed too.
    const file = await person.browser.do<Report>(EXPORT, {
      at: shop.at,
      request: request("salesByCustomer"),
      format: "CSV",
    })
    expect(file.tables).toEqual(
      (await run("salesByCustomer", {}, shop.owner, madurai)).tables
    )
  })

  it("writes every export into the history", async () => {
    await shop.owner.browser.do(EXPORT, {
      at: shop.at,
      request: request("dayBook"),
      format: "PDF",
    })
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select entity_label from audit_log where action = 'data.exported' and actor_id = $1 order by seq desc limit 1`,
        [shop.owner.id]
      )
      expect(rows[0].entity_label).toBe("Day book, PDF")
    })
  })

  it("still counts what somebody who left has sold", async () => {
    const person: Person = await join(shop.place, "Sales", "chennai", "Leaving Lata")
    const sale = await shop.issue(
      "invoice",
      shop.values(shop.known.customer, [lineOf(shop.known.stitching, 1, 70_000)]),
      person
    )
    expect(sale.status).toBe("open")
    await superuser((client) =>
      client
        .query(`delete from role_assignments where user_id = $1`, [person.id])
        .then(() =>
          client.query(`delete from memberships where user_id = $1`, [person.id])
        )
    )
    const report = await run("salesByPerson")
    expect(amounts(report, "Total")[1]).toBe(-(await ledger("sales", YEAR.from, YEAR.to)))
  })
})
