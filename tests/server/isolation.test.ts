import type { GraphQLField, GraphQLInputType } from "graphql"
import { beforeAll, describe, expect, it } from "vitest"
import { schema } from "@/server/graphql/schema"
import { createOrganisation, join, superuser, type Person } from "./browser"
import { lineOf, openShop, type Shop } from "./trade"

/**
 * Every operation that works inside an organisation, tried by the wrong people. They are taken from
 * the schema itself, so that a new one is tried too without anybody remembering to add it here.
 */
type Operation = { kind: "query" | "mutation"; field: GraphQLField<unknown, unknown> }

const roots = [
  ["query", schema.getQueryType()!],
  ["mutation", schema.getMutationType()!],
] as const
const OPERATIONS: Operation[] = roots.flatMap(([kind, root]) =>
  Object.values(root.getFields())
    .filter((field) => field.args.some((argument) => argument.name === "at"))
    .map((field) => ({ kind, field }))
)

const SCALARS: Record<string, unknown> = {
  String: "x",
  Int: 1,
  Float: 1,
  Boolean: true,
  Day: "2026-04-01",
  DateTime: "2026-04-01T00:00:00Z",
  Paise: 100,
  Quantity: 1000,
  RuleDocument: [],
  PayRuleDocument: {},
  ProfileDocument: {},
}

/*
 * The types are read by their class names. The library's own helpers would refuse them, because
 * the schema was built with another copy of it than a test loads.
 */
type AnyType = {
  name: string
  ofType?: AnyType
  getValues?: () => { name: string }[]
  getFields?: () => Record<string, { name: string; type: AnyType }>
}
const kindOf = (type: AnyType) => type.constructor.name
const innermost = (type: AnyType): AnyType =>
  type.ofType ? innermost(type.ofType) : type

/** Something of the right shape for any argument, with the given id wherever an id goes. */
function valueFor(type: AnyType, id: string): unknown {
  if (kindOf(type) === "GraphQLNonNull") return valueFor(type.ofType!, id)
  if (kindOf(type) === "GraphQLList") return [valueFor(type.ofType!, id)]
  if (kindOf(type) === "GraphQLEnumType") return type.getValues!()[0].name
  if (kindOf(type) === "GraphQLInputObjectType")
    return Object.fromEntries(
      Object.values(type.getFields!()).map((field) => [
        field.name,
        valueFor(field.type, id),
      ])
    )
  return type.name === "ID" ? id : SCALARS[type.name]
}

const asType = (type: GraphQLInputType) => type as unknown as AnyType

function request({ kind, field }: Operation, at: object, id: string) {
  const declared = field.args.map((argument) => `$${argument.name}: ${argument.type}`)
  const passed = field.args.map((argument) => `${argument.name}: $${argument.name}`)
  const named = innermost(field.type as unknown as AnyType)
  const selection = ["GraphQLScalarType", "GraphQLEnumType"].includes(kindOf(named))
    ? ""
    : " { __typename }"
  return {
    query: `${kind}(${declared.join(", ")}) { ${field.name}(${passed.join(", ")})${selection} }`,
    variables: Object.fromEntries(
      field.args.map((argument) => [
        argument.name,
        argument.name === "at" ? at : valueFor(asType(argument.type), id),
      ])
    ),
  }
}

const takesIds = ({ field }: Operation) =>
  JSON.stringify(request({ kind: "query", field }, {}, "THE-ID").variables).includes(
    "THE-ID"
  )

let shop: Shop
let outsider: Person
let elsewhere: { organisation: string }
let ofMadurai: Person
let theirs: Record<string, string>

/** One figure for everything an organisation has, in every table that names it. */
async function fingerprint(organisation: string) {
  let found = ""
  await superuser(async (client) => {
    const { rows: tables } = await client.query<{ table_name: string }>(
      `select table_name from information_schema.columns
       where table_schema = 'public' and column_name = 'org_id' order by 1`
    )
    for (const { table_name } of tables) {
      const { rows } = await client.query<{ sum: string }>(
        `select md5(coalesce(string_agg(t::text, '' order by t::text), '')) as sum
         from ${table_name} t
         where org_id = (select id from organisations where slug = $1)`,
        [organisation]
      )
      found += `${table_name}:${rows[0].sum}\n`
    }
  })
  return found
}

beforeAll(async () => {
  shop = await openShop()
  await shop.buy(shop.known.saree, 5, 100_000)
  const invoice = await shop.issue(
    "invoice",
    shop.values(shop.known.customer, [lineOf(shop.known.saree, 1, 200_000)])
  )
  ofMadurai = await join(shop.place, "Admin", "madurai")
  const other = await createOrganisation("Outside Mills")
  outsider = other.owner
  elsewhere = other.at
  theirs = {
    branch: shop.place.branchId("chennai"),
    role: shop.place.roleId("Accountant"),
    customer: shop.known.customer,
    item: shop.known.saree,
    account: shop.known.bank,
    document: invoice.id,
    person: shop.owner.id,
  }
})

describe("somebody outside an organisation", () => {
  it("has operations to try", () => {
    expect(OPERATIONS.length).toBeGreaterThan(100)
  })

  it("is refused by every operation that names it", async () => {
    const through: string[] = []
    for (const operation of OPERATIONS) {
      const { query, variables } = request(operation, shop.at, theirs.document)
      const reply = await outsider.browser.send(query, variables)
      if (!["NOT_FOUND", "NOT_ALLOWED"].includes(reply.error?.code ?? ""))
        through.push(`${operation.field.name}: ${reply.error?.message ?? "answered"}`)
    }
    expect(through).toEqual([])
  })

  it("changes and reads nothing by using its ids in an organisation of their own", async () => {
    const before = await fingerprint(shop.place.slug)
    // The sum of nothing, which would mean that the figure looks at the wrong place.
    expect(before).not.toContain("contacts:d41d8cd98f00b204e9800998ecf8427e")
    const seen: string[] = []
    const malformed: string[] = []
    for (const operation of OPERATIONS.filter(takesIds)) {
      for (const [what, id] of Object.entries(theirs)) {
        const { query, variables } = request(operation, elsewhere, id)
        const reply = await outsider.browser.send(query, variables)
        if (reply.error?.code === "GRAPHQL_VALIDATION_FAILED")
          malformed.push(`${operation.field.name}: ${reply.error.message}`)
        // Names that exist only in the shop must never come back.
        if (
          /Lakshmi|Kochi Fashions|Erode Mills|Test Textiles/.test(JSON.stringify(reply))
        )
          seen.push(`${operation.field.name} with their ${what}`)
      }
    }
    expect(malformed).toEqual([])
    expect(seen).toEqual([])
    expect(await fingerprint(shop.place.slug)).toBe(before)
    // One request for every operation, so it grows with the app.
  }, 60_000)
})

describe("somebody of another branch", () => {
  it("is refused by every operation that names a branch that is not theirs", async () => {
    const at = { ...shop.at, branch: "chennai" }
    const before = await fingerprint(shop.place.slug)
    const through: string[] = []
    for (const operation of OPERATIONS) {
      const { query, variables } = request(operation, at, theirs.document)
      const reply = await ofMadurai.browser.send(query, variables)
      if (!["NOT_FOUND", "NOT_ALLOWED"].includes(reply.error?.code ?? ""))
        through.push(`${operation.field.name}: ${reply.error?.message ?? "answered"}`)
    }
    expect(through).toEqual([])
    expect(await fingerprint(shop.place.slug)).toBe(before)
  })
})
