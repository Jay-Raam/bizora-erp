import type pg from "pg"
import { authDatabase } from "@/server/db/client"
import { users } from "@/server/db/schema"
import { inWorkspace } from "@/server/modules/access/workspace"
import {
  addBranch,
  createOrganisation,
} from "@/server/modules/organisation/organisation.service"
import { startSession } from "@/server/security/sessions"
import { asSuperuser } from "../local-postgres"

export const CLIENT = { ip: null, userAgent: "Load test" }

/** Two years of a busy company. */
const SIZE = { invoices: 100_000, customers: 5_000, items: 2_000, people: 20 }

export type LoadPlace = {
  organisation: string
  branchId: string
  customerIds: string[]
  itemIds: string[]
  invoiceIds: string[]
  bankId: string
  /** One signed-in person each. */
  tokens: string[]
}

/** Fills an empty database. Every later run uses the same one. */
export async function prepareData(port: number, database: string): Promise<LoadPlace> {
  if ((await authDatabase().$count(users)) === 0) {
    console.log("Making two years of sample data (about a minute)...")
    const slug = await addCompany()
    await asSuperuser(port, database, (client) => addVolume(client, slug))
  }
  return readPlace(port, database)
}

async function addCompany(): Promise<string> {
  const people = await authDatabase()
    .insert(users)
    .values(
      Array.from({ length: SIZE.people }, (_, index) => ({
        name: `Load Person ${index + 1}`,
        email: `load.${index + 1}@example.com`,
        // Nobody can sign in with this. The test starts its sessions by itself.
        passwordHash: "none",
      }))
    )
    .returning({ id: users.id })
  const now = Date.now()
  const owner = { id: people[0].id, userId: people[0].id, mfaAt: now, provedAt: now }
  const gstin = "33AAAAA0000A1Z9"
  const organisation = await createOrganisation(owner, CLIENT, {
    organisation: { name: "Load Test Textiles", trade: "Fabric" },
    branch: {
      name: "Chennai",
      code: "CHN",
      stateCode: "33",
      gstin,
      address: "1 Main Road",
      phone: "",
      contact: "",
    },
  })
  await inWorkspace(owner, CLIENT, { organisation }, "branch.add", async (workspace) => {
    for (const [name, code] of [
      ["Madurai", "MDU"],
      ["Salem", "SLM"],
    ])
      await addBranch(workspace, {
        name,
        code,
        stateCode: "33",
        gstin,
        address: "2 Main Road",
        phone: "",
        contact: "",
      })
  })
  return organisation
}

/**
 * Written straight into the tables, with the triggers off, because a hundred thousand invoices one
 * by one would take an hour. The figures still agree with each other.
 */
async function addVolume(client: pg.Client, slug: string) {
  const run = (sql: string) => client.query(sql)
  await run(`set session_replication_role = replica`)
  await run(`update organisations set mfa_policy = 'optional' where slug = '${slug}'`)
  await run(
    `create temp table org as select id from organisations where slug = '${slug}'`
  )
  await run(`insert into memberships (org_id, user_id, is_owner)
    select org.id, users.id, true from org, users on conflict (org_id, user_id) do nothing`)
  await run(`create temp table place as
    select id, code, row_number() over (order by code) - 1 as n from branches where org_id = (select id from org)`)
  await run(
    `create temp table account as select id, system_key from accounts where org_id = (select id from org)`
  )
  await run(`insert into contacts (org_id, name, is_customer, is_vendor, state_code, address)
    select org.id, 'Customer ' || lpad(n::text, 5, '0') || ' Stores', true, n % 20 = 0, '33', n || ' Bazaar Street'
    from org, generate_series(1, ${SIZE.customers}) n`)
  await run(`insert into items (org_id, code, name, kind, unit, hsn, sale_rate, purchase_rate, tracks_stock)
    select org.id, 'L' || n, 'Fabric ' || lpad(n::text, 5, '0'), 'goods', 'pcs', '5208', 50000, 30000, true
    from org, generate_series(1, ${SIZE.items}) n`)
  await run(`insert into item_gst_rates (org_id, item_id, rate, starts_on)
    select org_id, id, 500, '2017-07-01' from items`)
  await run(`insert into branch_stock (org_id, branch_id, item_id, quantity, value)
    select i.org_id, p.id, i.id, 100000000, 3000000000 from items i, place p`)
  await run(
    `create temp table customer as select id, name, row_number() over () - 1 as n from contacts`
  )
  await run(
    `create temp table item as select id, name, row_number() over () - 1 as n from items`
  )
  // Two lines each, of 2 to 9 pieces at 500 rupees with 5% GST.
  await run(`create temp table inv as
    select s.n, uuidv7() as id, uuidv7() as entry_id, uuidv7() as payment_id, uuidv7() as payment_entry_id,
      p.id as branch_id, p.code, c.id as contact_id, c.name as contact,
      current_date - 1 - ((${SIZE.invoices} - s.n) * 700 / ${SIZE.invoices}) as date,
      (2 + s.n % 8) * 1000 as quantity, (2 + s.n % 8) * 50000 as line, s.n % 10 < 7 as is_paid
    from generate_series(1, ${SIZE.invoices}) s (n)
    join place p on p.n = s.n % 3 join customer c on c.n = (s.n * 7919::bigint) % ${SIZE.customers}`)
  await run(`create index on inv (n)`)
  await run(`insert into documents (id, org_id, branch_id, kind, number, contact_id, date, due_date, place_of_supply,
      taxable, cgst, sgst, igst, total, settled, status, seller, buyer, entry_id, tax_period, created_by)
    select inv.id, org.id, branch_id, 'invoice', code || '/L/' || n, contact_id, date, date + 30, '33',
      line * 2, line / 20, line / 20, 0, line * 21 / 10, case when is_paid then line * 21 / 10 else 0 end, 'open',
      '{"name":"Load Test Textiles","gstin":"33AAAAA0000A1Z9","address":"","stateCode":"33"}',
      jsonb_build_object('name', contact, 'gstin', '', 'address', '', 'stateCode', '33'),
      entry_id, to_char(date, 'YYYY-MM'), (select id from users limit 1)
    from inv, org`)
  await run(`insert into document_lines (org_id, document_id, line_number, item_id, description, hsn, unit, quantity,
      rate, gst_rate, taxable, cgst, sgst, igst, cost)
    select org.id, inv.id, l, item.id, item.name, '5208', 'pcs', quantity, 50000, 500, line, line / 40, line / 40, 0, line * 6 / 10
    from inv, org, generate_series(1, 2) l join item on true
    where item.n = (inv.n * 31 + l * 977) % ${SIZE.items}`)
  await run(`insert into stock_movements (org_id, branch_id, item_id, date, quantity, value, quantity_after, value_after,
      source_type, source_id, label)
    select org.id, inv.branch_id, dl.item_id, inv.date, -dl.quantity, -dl.cost, 100000000, 3000000000, 'invoice', inv.id, code || '/L/' || n
    from inv join document_lines dl on dl.document_id = inv.id, org`)
  // What came in before, so that the stock is what all movements add up to.
  await run(`insert into stock_movements (org_id, branch_id, item_id, date, quantity, value, quantity_after, value_after,
      source_type, source_id, label)
    select s.org_id, s.branch_id, s.item_id, current_date - 800, s.quantity - coalesce(m.quantity, 0), s.value - coalesce(m.value, 0),
      s.quantity, s.value, 'adjustment', uuidv7(), 'Opening'
    from branch_stock s left join (select branch_id, item_id, sum(quantity) as quantity, sum(value) as value
      from stock_movements group by 1, 2) m using (branch_id, item_id)`)
  await run(`insert into journal_entries (id, org_id, branch_id, number, date, memo, source_type, source_id, posted_by)
    select entry_id, org.id, branch_id, 'LSI/' || n, date, 'Invoice ' || code || '/L/' || n || ', ' || contact, 'invoice', inv.id,
      (select id from users limit 1) from inv, org
    union all
    select payment_entry_id, org.id, branch_id, 'LRC/' || n, least(date + 20, current_date - 1), 'Received from ' || contact, 'receipt', payment_id,
      (select id from users limit 1) from inv, org where is_paid`)
  await run(`insert into journal_lines (org_id, entry_id, line_number, branch_id, account_id, date, debit, credit)
    select org.id, entry_id, side.n, branch_id, account.id, date,
      case when side.debit then line * side.part / 40 else 0 end, case when side.debit then 0 else line * side.part / 40 end
    from inv, org, (values (1, 'receivables', true, 84), (2, 'sales', false, 80), (3, 'output_cgst', false, 2),
      (4, 'output_sgst', false, 2), (5, 'cost_of_goods', true, 48), (6, 'inventory', false, 48)) side (n, key, debit, part)
      join account on account.system_key = side.key
    union all
    select org.id, payment_entry_id, side.n, branch_id, account.id, least(date + 20, current_date - 1),
      case when side.debit then line * 21 / 10 else 0 end, case when side.debit then 0 else line * 21 / 10 end
    from inv, org, (values (1, 'bank', true), (2, 'receivables', false)) side (n, key, debit)
      join account on account.system_key = side.key
    where is_paid`)
  await run(`insert into ledger_days (org_id, account_id, date, branch_id, debit, credit)
    select org_id, account_id, date, branch_id, sum(debit), sum(credit) from journal_lines group by 1, 2, 3, 4`)
  await run(`insert into payments (id, org_id, branch_id, kind, number, contact_id, date, amount, used, account_id, reference,
      plan, status, entry_id, created_by)
    select payment_id, org.id, branch_id, 'received', code || '/LR/' || n, contact_id, least(date + 20, current_date - 1),
      line * 21 / 10, line * 21 / 10, (select id from account where system_key = 'bank'), 'UTR' || n, '[]', 'posted',
      payment_entry_id, (select id from users limit 1) from inv, org where is_paid`)
  await run(`insert into settlements (org_id, document_id, payment_id, amount)
    select org.id, inv.id, payment_id, line * 21 / 10 from inv, org where is_paid`)
  await run(`set session_replication_role = origin`)
  await run(`vacuum analyze`)
}

async function readPlace(port: number, database: string): Promise<LoadPlace> {
  const place: Partial<LoadPlace> = {}
  await asSuperuser(port, database, async (client) => {
    const list = async (sql: string) =>
      (await client.query<{ id: string }>(sql)).rows.map((row) => row.id)
    ;[place.organisation] = await list(`select slug as id from organisations`)
    ;[place.branchId] = await list(`select id from branches where code = 'CHN'`)
    ;[place.bankId] = await list(`select id from accounts where system_key = 'bank'`)
    place.customerIds = await list(`select id from contacts order by random() limit 200`)
    place.itemIds = await list(`select id from items order by random() limit 200`)
    place.invoiceIds = await list(
      `select id from documents tablesample system (1) where kind = 'invoice' limit 200`
    )
  })
  const people = await authDatabase().select({ id: users.id }).from(users)
  place.tokens = await Promise.all(
    people.map(({ id }) => startSession(id, false, CLIENT))
  )
  return place as LoadPlace
}
