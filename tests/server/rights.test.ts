import { globSync, readFileSync } from "node:fs"
import { beforeAll, describe, expect, it } from "vitest"
import { readRule } from "@/server/graphql/access-rules"
import { schema } from "@/server/graphql/schema"
import { ALL_APPROVAL_KINDS } from "@/shared/approvals/approval.schema"
import {
  ALL_PERMISSIONS,
  allWith,
  approvalRight,
  PERMISSIONS,
  STARTER_ROLES,
  startPagesFor,
  withView,
  type Permission,
} from "@/shared/permissions"
import { ALL_REPORTS, reportEntry } from "@/shared/reports/catalog"
import { join, TODAY, type Person } from "./browser"
import {
  CANCEL,
  contactValues,
  CONVERT,
  DOCUMENTS,
  lineOf,
  NOTE,
  openShop,
  PAY,
  SAVE,
  SAVE_CONTACT,
  SUBMIT,
  type Shop,
} from "./trade"

const SAVE_ROLE = `mutation($at: PlaceInput!, $id: ID, $values: RoleInput!) { saveRole(at: $at, id: $id, values: $values) }`
const SET_ACTIVE = `mutation($at: PlaceInput!, $id: ID!, $active: Boolean!) { setRoleActive(at: $at, id: $id, active: $active) }`
const ROLES = `query($at: PlaceInput!) { roles(at: $at) { id name active startPage people permissions } }`
const PEOPLE = `query($at: PlaceInput!, $id: ID!) { rolePeople(at: $at, id: $id) { name branch } }`
const HISTORY = `query($at: PlaceInput!, $type: String, $id: ID) { history(at: $at, entityType: $type, entityId: $id) { total } }`
const DISCARD = `mutation($at: PlaceInput!, $id: ID!) { discardDocument(at: $at, id: $id) }`
const RULE = `mutation($at: PlaceInput!, $kind: String!, $steps: RuleDocument!) {
  saveApprovalRule(at: $at, kind: $kind, name: "Always", active: true, conditions: [], steps: $steps) }`
const WAITING = `query($at: PlaceInput!) { approvalsWaitingForMe(at: $at) { id kind } }`

let shop: Shop
let owner: Person
let count = 0

const roleValues = (permissions: Permission[], more: object = {}) => ({
  name: `Role ${++count}`,
  description: "",
  requiresMfa: false,
  startPage: "",
  permissions,
  ...more,
})
/** Somebody in Chennai who may do only this. */
async function personWith(...permissions: Permission[]) {
  const values = roleValues(permissions)
  const id = await owner.browser.do<string>(SAVE_ROLE, { at: shop.at, values })
  const person = await join(
    { ...shop.place, roleId: () => id },
    values.name,
    "chennai",
    values.name
  )
  return { ...person, roleId: id }
}
const codeOf = async (person: Person, query: string, variables: object) =>
  (await person.browser.send(query, { at: shop.at, ...variables })).error?.code
const invoiceValues = () =>
  shop.values(shop.known.customer, [lineOf(shop.known.saree, 1, 200_000)])

beforeAll(async () => {
  shop = await openShop()
  owner = shop.owner
  await shop.buy(shop.known.saree, 50, 100_000)
})

describe("the list of rights", () => {
  it("has no box that nothing on the server asks for", () => {
    const code = globSync("src/server/**/*.{ts,tsx}")
      .map((file) => readFileSync(file, "utf8"))
      .join("\n")
    const inRules = [schema.getQueryType()!, schema.getMutationType()!].flatMap((root) =>
      Object.values(root.getFields()).flatMap((field) =>
        [readRule(field.extensions)!.access].flat()
      )
    ) as string[]
    const known = new Set<string>([
      ...inRules,
      ...ALL_REPORTS.map((id) => reportEntry(id).right),
      ...ALL_APPROVAL_KINDS.map(approvalRight),
      // Asked for by the kind of record in history.service.ts.
      ...allWith("history"),
    ])
    const unused = ALL_PERMISSIONS.filter(
      (right) => !known.has(right) && !code.includes(`"${right}"`)
    )
    expect(unused).toEqual([])
  })
  it("gives everybody who may change something the right to see it", () => {
    for (const { name, permissions } of STARTER_ROLES) {
      const added = withView(permissions).filter((right) => !permissions.includes(right))
      // Approving needs no view: the request itself shows what it is about.
      expect({
        name,
        added: added.filter((right) => PERMISSIONS[right].action !== "view"),
      }).toEqual({ name, added: [] })
    }
    expect(withView(["quote.add"])).toEqual(
      ["quote.add", "quote.view"].sort(
        (a, b) =>
          ALL_PERMISSIONS.indexOf(a as Permission) -
          ALL_PERMISSIONS.indexOf(b as Permission)
      )
    )
  })
  it("offers only pages that the role can open as the first one", () => {
    expect(startPagesFor(["quote.view"])).toEqual([
      { path: "/sales/quotes", label: "Sales, Quotes" },
    ])
    expect(startPagesFor(["employeeFile.view"])).toEqual([])
  })
})

describe("one box at a time", () => {
  it("quotes do not open invoices, and a quote becomes one only with that right", async () => {
    const person = await personWith("quote.view", "quote.add")
    const list = (kind: string) => codeOf(person, DOCUMENTS, { kind })
    expect(await list("quote")).toBeUndefined()
    for (const kind of ["invoice", "creditNote", "bill", "purchaseOrder", "debitNote"])
      expect(await list(kind)).toBe("NOT_ALLOWED")
    const { id } = await shop.issue("quote", invoiceValues(), person)
    expect(await codeOf(person, CONVERT, { id })).toBe("NOT_ALLOWED")
    expect(await codeOf(person, SAVE, { kind: "invoice", values: invoiceValues() })).toBe(
      "NOT_ALLOWED"
    )
    expect(await codeOf(owner, CONVERT, { id })).toBeUndefined()
  })
  it("adding, changing and deleting are three rights", async () => {
    const writer = await personWith("invoice.add")
    const values = invoiceValues()
    const id = await writer.browser.do<string>(SAVE, {
      at: shop.at,
      kind: "invoice",
      values,
    })
    expect(await codeOf(writer, SAVE, { kind: "invoice", id, values })).toBe(
      "NOT_ALLOWED"
    )
    expect(await codeOf(writer, DISCARD, { id })).toBe("NOT_ALLOWED")

    const editor = await personWith("invoice.edit")
    expect(await codeOf(editor, SAVE, { kind: "invoice", values })).toBe("NOT_ALLOWED")
    expect(await codeOf(editor, SAVE, { kind: "invoice", id, values })).toBeUndefined()
    expect(await codeOf(editor, SUBMIT, { id })).toBe("NOT_ALLOWED")

    expect(await codeOf(writer, SUBMIT, { id })).toBeUndefined()
    expect(await codeOf(writer, CANCEL, { id })).toBe("NOT_ALLOWED")
    const remover = await personWith("invoice.delete")
    expect(await codeOf(remover, CANCEL, { id })).toBeUndefined()
  })
  it("a credit note needs its own right, not the one for invoices", async () => {
    const { id } = await shop.sell(shop.known.saree, 2, 200_000)
    const { lines } = await shop.document(id)
    const values = {
      date: TODAY,
      reason: "Wrong colour",
      returnsStock: true,
      lines: [{ lineId: lines[0].id, quantity: 1000 }],
    }
    const seller = await personWith("invoice.add", "invoice.edit", "invoice.delete")
    expect(await codeOf(seller, NOTE, { sourceId: id, values })).toBe("NOT_ALLOWED")
    const noter = await personWith("invoice.view", "creditNote.add")
    expect(await codeOf(noter, NOTE, { sourceId: id, values })).toBeUndefined()
  })
  it("money received and money paid are apart", async () => {
    const cashier = await personWith("receipt.add")
    const values = shop.payment(shop.known.customer, 10_000, [])
    expect(await codeOf(cashier, PAY, { kind: "received", values })).toBeUndefined()
    const paid = shop.payment(shop.known.vendor, 10_000, [])
    expect(await codeOf(cashier, PAY, { kind: "paid", values: paid })).toBe("NOT_ALLOWED")
  })
  it("a business that is customer and vendor needs both rights", async () => {
    const person = await personWith("customer.add", "customer.edit")
    const save = (values: object, id: string | null = null) =>
      codeOf(person, SAVE_CONTACT, { id, values })
    expect(await save(contactValues("Only Customer"))).toBeUndefined()
    expect(await save(contactValues("Both", { isVendor: true }))).toBe("NOT_ALLOWED")
    expect(
      await save(contactValues("Erode Mills", { isCustomer: true }), shop.known.vendor)
    ).toBe("NOT_ALLOWED")
    const list = (side: string) =>
      codeOf(
        person,
        `query($at: PlaceInput!, $side: Side!) { contacts(at: $at, side: $side) { total } }`,
        { side }
      )
    expect(await list("sales")).toBeUndefined()
    expect(await list("purchases")).toBe("NOT_ALLOWED")
  })
  it("the history of one record does not open the whole history", async () => {
    const { id } = await shop.sell(shop.known.saree, 1, 200_000)
    const person = await personWith("invoice.history")
    expect(await codeOf(person, HISTORY, { type: "invoice", id })).toBeUndefined()
    expect(await codeOf(person, HISTORY, {})).toBe("NOT_ALLOWED")
    expect(await codeOf(person, HISTORY, { type: "invoice" })).toBe("NOT_ALLOWED")
    expect(await codeOf(person, HISTORY, { type: "role", id })).toBe("NOT_ALLOWED")
  })
  it("approving counts for one kind of request", async () => {
    const invoices = await personWith("invoice.approve")
    const orders = await personWith("purchaseOrder.approve")
    const steps = [{ approvers: [{ type: "right" }], needs: "one", timeLimit: null }]
    await owner.browser.do(RULE, { at: shop.at, kind: "purchaseOrder", steps })
    const writer = await personWith("purchaseOrder.add")
    const values = shop.values(shop.known.vendor, [lineOf(shop.known.saree, 1, 100_000)])
    const { status } = await shop.issue("purchaseOrder", values, writer)
    expect(status).toBe("approval")
    const waiting = (person: Person) =>
      person.browser.do<{ kind: string }[]>(WAITING, { at: shop.at })
    expect(await waiting(orders)).toMatchObject([{ kind: "purchaseOrder" }])
    expect(await waiting(invoices)).toEqual([])
  })
})

describe("a role", () => {
  it("that is switched off gives nothing, from the next click on", async () => {
    const person = await personWith("quote.view")
    const list = () => codeOf(person, DOCUMENTS, { kind: "quote" })
    expect(await list()).toBeUndefined()
    await owner.browser.do(SET_ACTIVE, { at: shop.at, id: person.roleId, active: false })
    expect(await list()).toBe("NOT_ALLOWED")
    const roles = await owner.browser.do<
      { id: string; active: boolean; people: number }[]
    >(ROLES, { at: shop.at })
    expect(roles.find((role) => role.id === person.roleId)).toMatchObject({
      active: false,
      people: 1,
    })
    await owner.browser.do(SET_ACTIVE, { at: shop.at, id: person.roleId, active: true })
    expect(await list()).toBeUndefined()
  })
  it("creating and changing roles are two rights, and nobody gives more than they have", async () => {
    // Roles belong to the whole organisation, so this one has to cover every branch.
    const id = await owner.browser.do<string>(SAVE_ROLE, {
      at: shop.at,
      values: roleValues(["role.add", "quote.view"]),
    })
    const maker = await join({ ...shop.place, roleId: () => id }, "Maker")
    const save = (permissions: Permission[], roleId: string | null = null) =>
      codeOf(maker, SAVE_ROLE, { id: roleId, values: roleValues(permissions) })
    expect(await save(["quote.view"])).toBeUndefined()
    expect(await save(["invoice.view"])).toBe("NOT_ALLOWED")
    expect(await save(["quote.view"], id)).toBe("NOT_ALLOWED")
    expect(await codeOf(maker, SET_ACTIVE, { id, active: false })).toBe("NOT_ALLOWED")
  })
  it("keeps only a first page that it can open, and always gets the right to see", async () => {
    const save = (values: object) =>
      owner.browser.send(SAVE_ROLE, { at: shop.at, values })
    const wrong = await save(roleValues(["quote.add"], { startPage: "/sales/invoices" }))
    expect(wrong.error?.field).toBe("startPage")
    const outside = await save(
      roleValues(["quote.add"], { startPage: "https://evil.example" })
    )
    expect(outside.error?.field).toBe("startPage")
    const saved = await save(roleValues(["quote.add"], { startPage: "/sales/quotes" }))
    const roles = await owner.browser.do<{ id: string; permissions: string[] }[]>(ROLES, {
      at: shop.at,
    })
    const role = roles.find((entry) => entry.id === saved.data!.saveRole)
    expect(role).toMatchObject({ startPage: "/sales/quotes" })
    expect(role!.permissions.sort()).toEqual(["quote.add", "quote.view"])
  })
  it("lists its people with their branch", async () => {
    const person = await personWith("quote.view")
    expect(
      await owner.browser.do(PEOPLE, { at: shop.at, id: person.roleId })
    ).toMatchObject([{ branch: "Chennai" }])
    expect(await codeOf(person, PEOPLE, { id: person.roleId })).toBe("NOT_ALLOWED")
  })
})
