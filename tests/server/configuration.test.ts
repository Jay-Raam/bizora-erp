import { beforeAll, describe, expect, it } from "vitest"
import { EXTRA_FIELDS, fieldValuesSchema } from "@/shared/people/extra-fields"
import {
  createOrganisation,
  join,
  superuser,
  type Person,
  type TestOrganisation,
} from "./browser"

const MENUS = `mutation($at: PlaceInput!, $id: ID!, $hidden: [String!]!) { setBranchMenus(at: $at, id: $id, hidden: $hidden) }`
const FIELDS = `mutation($at: PlaceInput!, $keys: [String!]!) { setEmployeeFields(at: $at, keys: $keys) }`
const ADD = `mutation($at: PlaceInput!, $values: NewEmployeeInput!) { addEmployee(at: $at, values: $values) }`
const SAVE = `mutation($at: PlaceInput!, $id: ID!, $values: [EmployeeFieldValueInput!]!) { saveEmployeeExtra(at: $at, id: $id, values: $values) }`
const EMPLOYEE = `query($at: PlaceInput!, $id: ID!) { employee(at: $at, id: $id) { private { extra { key value } } } }`
const HISTORY = `query($at: PlaceInput!, $type: String) { history(at: $at, entityType: $type) { rows { action changes { field before after } } } }`

type Extra = { private: { extra: { key: string; value: string }[] } | null }

let place: TestOrganisation
let owner: Person
let hr: Person
let auditor: Person
let id = ""

const send = (person: Person, query: string, variables: object = {}) =>
  person.browser.send(query, { at: place.at, ...variables })
const run = <Value>(person: Person, query: string, variables: object = {}) =>
  person.browser.do<Value>(query, { at: place.at, ...variables })
const historyOf = async (type: string) =>
  (await run<{ rows: unknown[] }>(owner, HISTORY, { type })).rows
const extra = async (person: Person) =>
  (await run<Extra>(person, EMPLOYEE, { id })).private

beforeAll(async () => {
  place = await createOrganisation("Field Mills")
  owner = place.owner
  hr = await join(place, "HR")
  auditor = await join(place, "Auditor")
  id = await run<string>(hr, ADD, {
    values: {
      name: "Selvi",
      email: "",
      phone: "",
      address: "",
      emergencyName: "",
      emergencyPhone: "",
      branchId: place.branchId("chennai"),
      jobTitle: "Weaver",
      code: "",
      joinedOn: "2020-01-01",
    },
  })
})

describe("the menu of a branch", () => {
  it("keeps what is left out and writes it into the history", async () => {
    const values = { id: place.branchId("madurai"), hidden: ["/reports", "/gst"] }
    await run(owner, MENUS, values)
    expect(await historyOf("branch")).toContainEqual(
      expect.objectContaining({ action: "branch.menus" })
    )
  })

  it.each([["/settings/organisation"], ["/settings"], ["https://evil.example"]])(
    "never leaves out %s",
    async (path) => {
      const values = { id: place.branchId("madurai"), hidden: [path] }
      expect((await send(owner, MENUS, values)).error?.code).toBe("INVALID")
    }
  )

  it("needs the right to change branches", async () => {
    const values = { id: place.branchId("madurai"), hidden: [] }
    expect((await send(auditor, MENUS, values)).error?.code).toBe("NOT_ALLOWED")
  })
})

describe("the optional details of employees", () => {
  it("has each field once", () => {
    const keys = EXTRA_FIELDS.map((field) => field.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it.each([
    [{ key: "passportUntil", value: "soon" }],
    [{ key: "children", value: "two" }],
    [{ key: "bloodGroup", value: "Z" }],
    [{ key: "nothing", value: "x" }],
  ])("refuses %o", (entry) => {
    expect(fieldValuesSchema.safeParse([entry]).success).toBe(false)
  })

  it("asks only for what the company chose, and stores it encrypted", async () => {
    const values = [{ key: "passportNo", value: "M1234567" }]
    expect((await send(hr, SAVE, { id, values })).error?.field).toBe("passportNo")
    expect((await send(hr, FIELDS, { keys: ["passportNo"] })).error?.code).toBe(
      "NOT_ALLOWED"
    )
    await run(owner, FIELDS, { keys: ["passportNo", "motherName"] })
    await run(hr, SAVE, { id, values })
    expect((await extra(hr))!.extra).toContainEqual(values[0])

    let stored: Buffer = Buffer.alloc(0)
    await superuser(async (client) => {
      const { rows } = await client.query<{ extra: Buffer }>(
        "select extra from employees where id = $1",
        [id]
      )
      stored = rows[0].extra
    })
    expect(stored.length).toBeGreaterThan(20)
    expect(stored.includes("M1234567")).toBe(false)
    expect(JSON.stringify(await historyOf("employee"))).not.toContain("M1234567")
  })

  it("keeps a value while its field is switched off", async () => {
    await run(owner, FIELDS, { keys: ["motherName"] })
    expect((await extra(hr))!.extra).toEqual([{ key: "motherName", value: "" }])
    await run(hr, SAVE, { id, values: [{ key: "motherName", value: "Kamala" }] })
    await run(owner, FIELDS, { keys: ["passportNo", "motherName"] })
    expect((await extra(hr))!.extra).toContainEqual({
      key: "passportNo",
      value: "M1234567",
    })
  })

  it("is not shown or changed without the right", async () => {
    expect(await extra(auditor)).toBeNull()
    const values = [{ key: "motherName", value: "Somebody" }]
    expect((await send(auditor, SAVE, { id, values })).error?.code).toBe("NOT_ALLOWED")
    const other = await createOrganisation("Prying Mills")
    const reply = await other.owner.browser.send(SAVE, { at: other.at, id, values })
    expect(reply.error?.code).toBe("NOT_FOUND")
  })
})

describe("the roles list", () => {
  const PAGE = `query($at: PlaceInput!, $first: Int, $after: String, $search: String) {
    rolePage(at: $at, first: $first, after: $after, search: $search, sort: { field: name, descending: false }) {
      rows { name } total nextCursor } }`
  type Page = { rows: { name: string }[]; total: number; nextCursor: string | null }

  it("is searched, sorted and paged on the server", async () => {
    const first = await run<Page>(owner, PAGE, { first: 3 })
    expect(first.rows).toHaveLength(3)
    expect(first.total).toBeGreaterThan(3)
    const second = await run<Page>(owner, PAGE, { first: 3, after: first.nextCursor })
    const names = [...first.rows, ...second.rows].map((row) => row.name)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    const found = await run<Page>(owner, PAGE, { search: "account" })
    expect(found.rows.map((row) => row.name)).toContain("Accountant")
    expect(found.total).toBe(found.rows.length)
  })
})
