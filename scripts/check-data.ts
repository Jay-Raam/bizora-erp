import pg from "pg"

/**
 * Proves that a database is whole: after a restore, after a move, or whenever somebody asks.
 * It only reads. Needs DATABASE_OWNER_URL, because it looks at every company at once.
 *
 * It also prints a seal for the history of each company: how many entries there are, and the hash of
 * the last one, which depends on all before it. Kept somewhere else, a seal shows later whether
 * even the newest entries were changed or removed: `pnpm check:data company:1234:abcdef...`
 */

type Check = { name: string; /** Gives one row for each mistake. */ sql: string }

const CHECKS: Check[] = [
  {
    name: "Every entry has equal debits and credits in each branch",
    sql: `select entry_id from journal_lines group by entry_id, branch_id having sum(debit) <> sum(credit)`,
  },
  {
    name: "The totals for each day are the same as the entries",
    sql: `select coalesce(d.account_id, l.account_id) from ledger_days d
      full join (select org_id, account_id, date, branch_id, sum(debit) as debit, sum(credit) as credit
        from journal_lines group by 1, 2, 3, 4) l using (org_id, account_id, date, branch_id)
      where (d.debit, d.credit) is distinct from (l.debit, l.credit)`,
  },
  {
    name: "What is paid on each document is the same as its settlements",
    sql: `select d.id from documents d
      left join (select id, sum(amount) as amount from (
        select document_id as id, amount from settlements where undone_at is null
        union all select note_id, amount from settlements where undone_at is null and note_id is not null
      ) parts group by id) s on s.id = d.id
      where d.settled <> coalesce(s.amount, 0)`,
  },
  {
    name: "The stock is the same as its movements",
    sql: `select s.item_id from branch_stock s
      left join (select branch_id, item_id, sum(quantity) as quantity, sum(value) as value
        from stock_movements group by 1, 2) m using (branch_id, item_id)
      where (s.quantity, s.value) is distinct from (coalesce(m.quantity, 0), coalesce(m.value, 0))`,
  },
  {
    name: "Every file of an employee has its contents",
    sql: `select f.id from employee_files f left join employee_file_contents c on c.file_id = f.id
      where c.file_id is null or length(c.sealed) <> f.bytes + 28`,
  },
  {
    name: "Every table hides other companies",
    sql: `select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`,
  },
]

async function main() {
  const connectionString = process.env.DATABASE_OWNER_URL
  if (!connectionString) throw new Error("Set DATABASE_OWNER_URL first")
  const client = new pg.Client({ connectionString })
  await client.connect()
  let mistakes = 0
  const report = (name: string, count: number) => {
    mistakes += count
    console.log(
      `${count === 0 ? "ok     " : "WRONG  "}${name}${count ? ` (${count})` : ""}`
    )
  }
  try {
    // One moment for all of them, also while people are working.
    await client.query("begin transaction isolation level repeatable read read only")
    for (const { name, sql } of CHECKS)
      report(name, (await client.query(sql)).rowCount ?? 0)

    const { rows: companies } = await client.query<{ id: string; slug: string }>(
      "select id, slug from organisations order by slug"
    )
    let broken = 0
    for (const { id } of companies) {
      await client.query(
        "select set_config('app.org_id', $1, true), set_config('app.branch_ids', 'all', true)",
        [id]
      )
      const { rows } = await client.query<{ problem: string | null }>(
        "select audit_log_first_problem() as problem"
      )
      if (rows[0].problem !== null) broken++
    }
    report("The history of every company is unchanged", broken)
    for (const seal of process.argv.slice(2)) {
      const [slug, seq, hash] = seal.split(":")
      const { rowCount } = await client.query(
        `select 1 from audit_log a join organisations o on o.id = a.org_id
         where o.slug = $1 and a.seq = $2 and encode(a.hash, 'hex') = $3`,
        [slug, seq, hash]
      )
      report(`The history of ${slug} still has entry ${seq}`, rowCount === 1 ? 0 : 1)
    }
    const { rows: seals } = await client.query<{ seal: string }>(
      `select distinct on (o.slug) concat_ws(':', o.slug, a.seq, encode(a.hash, 'hex')) as seal
       from audit_log a join organisations o on o.id = a.org_id order by o.slug, a.seq desc`
    )
    for (const { seal } of seals) console.log(`seal   ${seal}`)

    const { rows } = await client.query<{ entries: string; last: Date | null }>(
      `select (select count(*) from journal_entries) as entries, (select max(at) from audit_log) as last`
    )
    console.log(
      `${companies.length} companies, ${rows[0].entries} entries, last change ${rows[0].last?.toISOString() ?? "never"}`
    )
  } finally {
    await client.end()
  }
  if (mistakes > 0) process.exit(1)
}

main().catch((error) => {
  console.error((error as Error).message)
  process.exit(1)
})
