import { readFileSync } from "node:fs"
import {
  buildSchema,
  GraphQLObjectType,
  GraphQLSchema,
  GraphQLString,
  parse,
  validate,
} from "graphql"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { guardSchema, readRule } from "@/server/graphql/access-rules"
import { schema } from "@/server/graphql/schema"
import { isPermission } from "@/shared/permissions"
import registered from "@/graphql/generated/persisted-documents.json"
import {
  APP,
  Browser,
  createOrganisation,
  INVITE,
  newEmail,
  register,
  superuser,
  type TestOrganisation,
} from "./browser"

describe("access rules", () => {
  const fields = [schema.getQueryType(), schema.getMutationType()].flatMap((root) =>
    Object.values(root!.getFields())
  )

  it.each(fields.map((field) => [field.name, field] as const))(
    "%s has a rule that fits",
    (_, field) => {
      const rule = readRule(field.extensions)!
      // "platform" is the admin above all organisations, so there is no place to name.
      const needsPlace = !["anyone", "signed-in", "platform"].includes(
        rule.access as string
      )
      expect(needsPlace).toBe(field.args.some((argument) => argument.name === "at"))
      if (needsPlace && rule.access !== "member")
        expect([rule.access].flat().every((access) => isPermission(access))).toBe(true)
    }
  )
  it("only signing in and registering are open to anyone", () => {
    const open = fields
      .filter((field) => readRule(field.extensions)?.access === "anyone")
      .map((field) => field.name)
    expect(open.sort()).toEqual([
      "checkResetCode",
      // A passkey is its own proof. The device offers it, and the server checks its signature.
      "finishPasskeySignIn",
      "finishRegistration",
      "finishSecondStep",
      "requestPasswordReset",
      "requestRegistration",
      "requestSignInCode",
      "setNewPassword",
      "signInWithCode",
      "signInWithPassword",
      "startPasskeySignIn",
    ])
  })
  it("the app does not start when an operation has no rule", () => {
    const query = new GraphQLObjectType({
      name: "Query",
      fields: { secret: { type: GraphQLString, resolve: () => "x" } },
    })
    expect(() => guardSchema(new GraphQLSchema({ query }))).toThrow(
      "Query.secret has no access rule"
    )
  })
  it("every operation refuses a request with no session", async () => {
    const closed = fields.filter(
      (field) => readRule(field.extensions)?.access !== "anyone"
    )
    for (const field of closed) {
      await expect(
        field.resolve!({}, {}, { session: null }, {} as never)
      ).rejects.toMatchObject({ code: "NOT_SIGNED_IN" })
    }
  })
})

describe("query limits", () => {
  const refused = async (query: string) =>
    (await new Browser().send(query)).error?.message
  it("refuses many sign-in tries packed into one request", async () => {
    const tries = Array.from(
      { length: 50 },
      (_, index) => `t${index}: signInWithCode(code: "${String(index).padStart(6, "0")}")`
    )
    expect(await refused(`mutation { ${tries.join(" ")} }`)).toMatch(/too large/)
  })
  it("refuses several operations sent as a list", async () => {
    const response = await fetchRaw(
      JSON.stringify([{ query: "{ me { email } }" }, { query: "{ me { email } }" }])
    )
    expect(((await response.json()) as { data?: object }).data).toBeUndefined()
  })
  it("refuses fragments and very wide queries", async () => {
    expect(await refused(`query { me { ...F } } fragment F on Me { email }`)).toMatch(
      /too large/
    )
    expect(await refused(`query { me { ${"email ".repeat(300)} } }`)).toMatch(/too large/)
  })
  it("refuses a very large body", async () => {
    const response = await fetchRaw(
      JSON.stringify({ query: "{ me { email } }", padding: "x".repeat(300_000) })
    )
    expect(response.status).toBe(400)
  })
  it("answers only to POST", async () => {
    const route = await import("@/app/api/graphql/route")
    expect(Object.keys(route)).toEqual(["POST"])
  })
})

async function fetchRaw(body: string) {
  const { handleGraphql } = await import("@/server/http/graphql-handler")
  const headers = {
    "content-type": "application/json",
    origin: APP,
    "x-keel-request": "1",
    "x-real-ip": "10.0.0.9",
  }
  return handleGraphql(
    new Request(`${APP}/api/graphql`, { method: "POST", headers, body })
  )
}

describe("in production", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })
  it("runs only the queries written in this project", async () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.resetModules()
    const { handleGraphql } = await import("@/server/http/graphql-handler")
    const send = async (body: object) => {
      const headers = {
        "content-type": "application/json",
        origin: APP,
        "sec-fetch-site": "same-origin",
        "x-keel-request": "1",
        "x-real-ip": "10.0.0.8",
      }
      const response = await handleGraphql(
        new Request(`${APP}/api/graphql`, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        })
      )
      return (await response.json()) as {
        data?: object
        errors?: { message: string; extensions?: { code: string } }[]
      }
    }
    const own = await send({ query: `query { me { email } }` })
    expect(own.data).toBeUndefined()
    expect(own.errors?.[0].message).toMatch(/persisted/i)
    expect(
      JSON.stringify(await send({ query: `{ __schema { types { name } } }` }))
    ).not.toContain("Mutation")

    const [hash] = Object.entries(registered).find(([, query]) =>
      (query as string).includes("query Me")
    )!
    const known = await send({
      extensions: { persistedQuery: { version: 1, sha256Hash: hash } },
    })
    expect(known.errors?.[0].extensions?.code).toBe("NOT_SIGNED_IN")
  })
  it("every registered query fits the API", () => {
    const api = buildSchema(readFileSync("src/graphql/generated/schema.graphql", "utf8"))
    for (const query of Object.values(registered))
      expect(validate(api, parse(query))).toEqual([])
  })
})

describe("problems on our side", () => {
  it("are hidden from the user", async () => {
    const { browser } = await register()
    await superuser((client) =>
      client.query(`alter table security_events rename to security_events_gone`)
    )
    const reply = await browser.send(`query { mySecurityEvents { id } }`)
    await superuser((client) =>
      client.query(`alter table security_events_gone rename to security_events`)
    )
    expect(reply.error).toEqual({
      message: "Something went wrong on our side. Please try again.",
      code: "UNAVAILABLE",
    })
  })
})

describe("lists", () => {
  const LIST = `query($at: PlaceInput!, $first: Int, $after: String, $search: String, $sort: TeamSort) {
    team(at: $at, first: $first, after: $after, search: $search, sort: $sort) { total nextCursor rows { id name } }
  }`
  type Team = {
    total: number
    nextCursor: string | null
    rows: { id: string; name: string }[]
  }
  let place: TestOrganisation

  beforeAll(async () => {
    place = await createOrganisation()
    await superuser(async (client) => {
      // Many people with the same name, which is where simple paging repeats or loses rows.
      await client.query(
        `with people as (
           insert into users (email, name, password_hash)
           select 'p' || n || '@example.com', case when n % 3 = 0 then 'Same Name' else 'Person ' || lpad(n::text, 2, '0') end, 'x'
           from generate_series(1, 30) n returning id)
         insert into memberships (org_id, user_id) select o.id, p.id from people p, organisations o where o.slug = $1`,
        [place.slug]
      )
    })
  })

  it.each([false, true])(
    "shows every row once across pages (descending: %s)",
    async (descending) => {
      const seen: string[] = []
      const names: string[] = []
      let after: string | null = null
      do {
        const page: Team = await place.owner.browser.do<Team>(LIST, {
          at: place.at,
          first: 7,
          after,
          sort: { field: "name", descending },
        })
        expect(page.total).toBe(31)
        seen.push(...page.rows.map((row) => row.id))
        names.push(...page.rows.map((row) => row.name))
        after = page.nextCursor
      } while (after)
      expect(seen).toHaveLength(31)
      expect(new Set(seen).size).toBe(31)
      const sorted = [...names].sort()
      expect(names).toEqual(descending ? sorted.reverse() : sorted)
    }
  )
  it("never returns more than 100 rows", async () => {
    const { rows } = await place.owner.browser.do<Team>(LIST, {
      at: place.at,
      first: 100_000,
    })
    expect(rows.length).toBeLessThanOrEqual(100)
  })
  it("searches for special characters as plain text", async () => {
    expect(
      (await place.owner.browser.do<Team>(LIST, { at: place.at, search: "%" })).total
    ).toBe(0)
    expect(
      (await place.owner.browser.do<Team>(LIST, { at: place.at, search: "' or 1=1 --" }))
        .total
    ).toBe(0)
    expect(
      (await place.owner.browser.do<Team>(LIST, { at: place.at, search: "same" })).total
    ).toBe(10)
  })
  it("refuses unknown sort columns and changed cursors", async () => {
    const { browser } = place.owner
    expect(
      (
        await browser.send(LIST, {
          at: place.at,
          sort: { field: "password_hash", descending: true },
        })
      ).error
    ).toBeDefined()
    const forged = Buffer.from(
      JSON.stringify(["name", "x'; drop table users; --", "not-an-id"])
    ).toString("base64url")
    expect((await browser.send(LIST, { at: place.at, after: forged })).error?.code).toBe(
      "INVALID"
    )
  })
})

describe("forms", () => {
  it("says which field is wrong", async () => {
    const place = await createOrganisation()
    const add = (gstin: string, code = "BLR") =>
      place.owner.browser.send(
        `mutation($at: PlaceInput!, $values: BranchInput!) { addBranch(at: $at, values: $values) }`,
        {
          at: place.at,
          values: { name: "Bengaluru", code, stateCode: "29", gstin },
        }
      )
    expect((await add("29AAAAA0000A1Z9")).error).toMatchObject({
      code: "INVALID",
      field: "gstin",
    })
    expect((await add("", "CHN")).error).toMatchObject({
      code: "CONFLICT",
      field: "code",
    })
    expect(
      (
        await place.owner.browser.send(INVITE, {
          at: place.at,
          email: "not an email",
          roleId: place.roleId("Viewer"),
        })
      ).error
    ).toMatchObject({ field: "email" })
    expect(
      (
        await place.owner.browser.send(INVITE, {
          at: place.at,
          email: newEmail(),
          roleId: "1 or 1=1",
        })
      ).error?.code
    ).toBe("INVALID")
  })
})
