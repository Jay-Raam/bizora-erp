import { beforeAll, describe, expect, it } from "vitest"
import {
  asDatabaseUser,
  createOrganisation,
  INVITE,
  join,
  newEmail,
  superuser,
  type TestOrganisation,
} from "./browser"

/** Goes around the app code and talks to PostgreSQL directly, as if the app had a serious mistake. */

const app = () => process.env.DATABASE_URL!
const auth = () => process.env.DATABASE_AUTH_URL!
const owner = () => process.env.TEST_OWNER_URL!

let first: TestOrganisation
let second: TestOrganisation
let firstId: string
let secondId: string

beforeAll(async () => {
  ;[first, second] = await Promise.all([
    createOrganisation("First"),
    createOrganisation("Second"),
  ])
  await superuser(async (client) => {
    const find = async (slug: string) =>
      (await client.query(`select id from organisations where slug = $1`, [slug])).rows[0]
        .id as string
    firstId = await find(first.slug)
    secondId = await find(second.slug)
  })
})

/** Runs SQL as the app, with the given person, organisation and branches set. */
function asApp(
  sql: string,
  values: unknown[] = [],
  as: { user?: string; org?: string; branches?: string } = {}
) {
  return asDatabaseUser(app(), async (client) => {
    await client.query("begin")
    await client.query(
      `select set_config('app.user_id', $1, true), set_config('app.org_id', $2, true), set_config('app.branch_ids', $3, true)`,
      [as.user ?? "", as.org ?? "", as.branches ?? ""]
    )
    const result = await client.query(sql, values)
    await client.query("rollback")
    return result
  })
}

const BUSINESS_TABLES = [
  "organisations",
  "branches",
  "memberships",
  "roles",
  "role_permissions",
  "role_assignments",
  "invites",
  "audit_log",
]

describe("row-level security", () => {
  it.each(BUSINESS_TABLES)("shows nothing from %s when nobody is set", async (table) => {
    expect((await asApp(`select 1 from ${table}`)).rowCount).toBe(0)
  })
  it.each(BUSINESS_TABLES.filter((table) => table !== "organisations"))(
    "shows only one organisation's rows from %s, with no filter in the query",
    async (table) => {
      const { rows } = await asApp(`select distinct org_id from ${table}`, [], {
        user: first.owner.id,
        org: firstId,
        branches: "all",
      })
      expect(rows.every((row) => row.org_id === firstId)).toBe(true)
    }
  )
  it("is on for every table", async () => {
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`
      )
      expect(rows).toEqual([])
    })
  })
  it("asks who is working once for each query, not for every row", async () => {
    await superuser(async (client) => {
      const { rows } = await client.query<{ name: string; rule: string }>(
        `select policyname as name, concat_ws(' ', qual, with_check) as rule from pg_policies
         where schemaname = 'public' and roles = '{keel_app}'`
      )
      expect(rows.length).toBeGreaterThan(50)
      const slow = rows.filter(({ rule }) =>
        /(?<!SELECT )app_(org_id|user_id|all_branches|branch_ids|pay_open|files_open)\(\)|app_sees_branch/.test(
          rule
        )
      )
      expect(slow.map(({ name }) => name)).toEqual([])
    })
  })
  it("keeps the sign-in tables for the other login", async () => {
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select tablename from pg_policies where 'keel_auth' = any(roles) and not ('keel_app' = any(roles)) order by 1`
      )
      expect(rows.map((row) => row.tablename)).toEqual([
        "email_outbox",
        // The business login has a rule of its own for this one, only for the platform admin.
        "organisation_requests",
        "passkeys",
        "password_history",
        "recovery_codes",
        "security_events",
        "sessions",
        "users",
      ])
    })
  })
  it("shows company requests to the business login only for the platform admin", async () => {
    await superuser((client) =>
      client.query(
        `insert into organisation_requests (user_id, contact_name, email, company, details)
         values ($1, 'Ravi', 'ravi@example.com', 'Ravi Mills', '{}')`,
        [first.owner.id]
      )
    )
    const { rows } = await asApp(`select id from organisation_requests`, [], {
      user: first.owner.id,
      org: firstId,
      branches: "all",
    })
    expect(rows).toEqual([])
  })
  it("hides other branches, even inside the organisation", async () => {
    const { rows } = await asApp(`select slug from branches`, [], {
      user: first.owner.id,
      org: firstId,
      branches: first.branchId("madurai"),
    })
    expect(rows).toEqual([{ slug: "madurai" }])
  })
  it("refuses to write into another organisation", async () => {
    const write = asApp(
      `insert into roles (org_id, name) values ($1, 'Planted')`,
      [secondId],
      { user: first.owner.id, org: firstId, branches: "all" }
    )
    await expect(write).rejects.toThrow(/row-level security/)
    const change = await asApp(
      `update organisations set name = 'Taken' where id = $1`,
      [secondId],
      { user: first.owner.id, org: firstId, branches: "all" }
    )
    expect(change.rowCount).toBe(0)
  })
  it("refuses links from one organisation to another, even for the table owner", async () => {
    await superuser(async (client) => {
      const link = client.query(
        `insert into role_assignments (org_id, user_id, role_id) values ($1, $2, $3)`,
        [firstId, first.owner.id, second.roleId("Admin")]
      )
      await expect(link).rejects.toThrow(/foreign key/)
    })
  })
})

describe("database logins", () => {
  it("the business login cannot read passwords, secrets or sessions", async () => {
    const as = { user: first.owner.id, org: firstId, branches: "all" }
    await expect(asApp(`select password_hash from users`, [], as)).rejects.toThrow(
      /permission denied/
    )
    await expect(asApp(`select mfa_secret from users`, [], as)).rejects.toThrow(
      /permission denied/
    )
    await expect(asApp(`select 1 from sessions`, [], as)).rejects.toThrow(
      /permission denied/
    )
    await expect(asApp(`select payload from email_outbox`, [], as)).rejects.toThrow(
      /permission denied/
    )
  })
  it("the business login cannot make anyone a member or an owner", async () => {
    const as = { user: first.owner.id, org: firstId, branches: "all" }
    await expect(
      asApp(
        `insert into memberships (org_id, user_id, is_owner) values ($1, $2, true)`,
        [secondId, first.owner.id],
        as
      )
    ).rejects.toThrow(/permission denied/)
    await expect(asApp(`update memberships set is_owner = true`, [], as)).rejects.toThrow(
      /permission denied/
    )
  })
  it("the sign-in login cannot read business data", async () => {
    for (const table of BUSINESS_TABLES) {
      const read = asDatabaseUser(auth(), (client) =>
        client.query(`select 1 from ${table}`)
      )
      await expect(read).rejects.toThrow(/permission denied/)
    }
  })
  it.each([
    ["app", app],
    ["auth", auth],
  ])("the %s login cannot bypass security or change tables", async (_, url) => {
    await asDatabaseUser(url(), async (client) => {
      const { rows } = await client.query(
        `select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname = current_user`
      )
      expect(rows[0]).toEqual({
        rolsuper: false,
        rolbypassrls: false,
        rolcreaterole: false,
        rolcreatedb: false,
      })
      await expect(
        client.query(`alter table roles disable row level security`)
      ).rejects.toThrow(/must be owner/)
      await expect(client.query(`create table planted (id int)`)).rejects.toThrow(
        /permission denied/
      )
    })
  })
})

describe("history", () => {
  const all = () => ({ user: first.owner.id, org: firstId, branches: "all" })

  it("records who did what, where, with old and new values", async () => {
    const { owner: person, at } = first
    await person.browser.do(
      `mutation($at: PlaceInput!, $id: ID!, $values: BranchInput!) { updateBranch(at: $at, id: $id, values: $values) }`,
      {
        at,
        id: first.branchId("madurai"),
        values: { name: "Madurai North", code: "MDU", stateCode: "33", gstin: "" },
      }
    )
    const { rows } = await person.browser.do<{ rows: unknown[] }>(
      `query($at: PlaceInput!) { history(at: $at, first: 1) { rows { person role action label branch changes { field before after } } } }`,
      { at }
    )
    expect(rows).toEqual([
      {
        person: "Olive Owner",
        role: "Owner",
        action: "branch.changed",
        label: "Madurai North",
        branch: "Madurai North",
        changes: [{ field: "Name", before: "Madurai", after: "Madurai North" }],
      },
    ])
  })
  it("cannot be changed or deleted by the app or by the table owner", async () => {
    await expect(
      asApp(`update audit_log set actor_name = 'Someone else'`, [], all())
    ).rejects.toThrow(/permission denied/)
    await expect(asApp(`delete from audit_log`, [], all())).rejects.toThrow(
      /permission denied/
    )
    for (const sql of [
      `delete from audit_log`,
      `update audit_log set actor_name = 'x'`,
      `truncate audit_log`,
    ]) {
      await expect(
        asDatabaseUser(owner(), (client) => client.query(sql))
      ).rejects.toThrow(/can only be added to/)
    }
  })
  it("ignores a faked person, time or number", async () => {
    const { rows } = await asApp(
      `with added as (insert into audit_log (org_id, actor_id, at, seq, actor_name, actor_role, action, entity_type, entity_label)
         values ($1, $2, '2001-01-01', 999, 'Faker', 'Owner', 'x', 'x', 'x') returning actor_id, at, seq)
       select actor_id, at > now() - interval '1 minute' as recent, seq::int from added`,
      [firstId, second.owner.id],
      all()
    )
    expect(rows[0]).toMatchObject({ actor_id: first.owner.id, recent: true })
    expect(rows[0].seq).not.toBe(999)
  })
  it("keeps its order when many things happen at once", async () => {
    const place = await createOrganisation()
    await Promise.all(
      Array.from({ length: 8 }, () =>
        place.owner.browser.do(INVITE, {
          at: place.at,
          email: newEmail(),
          roleId: place.roleId("Viewer"),
        })
      )
    )
    expect(
      await place.owner.browser.do(
        `query($at: PlaceInput!) { historyProblem(at: $at) }`,
        { at: place.at }
      )
    ).toBeNull()
  })
  it("shows when someone with full database access changed or removed an entry", async () => {
    const problem = `query($at: PlaceInput!) { historyProblem(at: $at) }`
    const forge = (place: TestOrganisation, sql: string) =>
      superuser(async (client) => {
        await client.query(`alter table audit_log disable trigger audit_log_add_only`)
        await client.query(sql, [place.slug])
        await client.query(`alter table audit_log enable trigger audit_log_add_only`)
      })
    const changed = await createOrganisation()
    await forge(
      changed,
      `update audit_log set entity_label = 'Nothing to see' where seq = 2 and org_id = (select id from organisations where slug = $1)`
    )
    expect(await changed.owner.browser.do(problem, { at: changed.at })).toBe(2)

    const removed = await createOrganisation()
    await join(removed, "Viewer")
    await forge(
      removed,
      `delete from audit_log where seq = 2 and org_id = (select id from organisations where slug = $1)`
    )
    expect(await removed.owner.browser.do(problem, { at: removed.at })).toBe(2)
  })
})
