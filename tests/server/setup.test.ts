import { beforeAll, describe, expect, it } from "vitest"
import { eq } from "drizzle-orm"
import { authDatabase } from "@/server/db/client"
import { users } from "@/server/db/schema"
import { approveRequest, submitRequest } from "@/server/modules/requests/requests.service"
import { EMPTY_PROFILE } from "@/shared/organisation/profile.schema"
import { register, superuser, type Person } from "./browser"
import { contactValues, itemValues, lineOf, SAVE_CONTACT, SAVE_ITEM } from "./trade"

const ORGANISATION = `query($at: PlaceInput!) { organisation(at: $at) { name branches { id slug code gstin invoicePrefix } } }`
const SETUP = `mutation($at: PlaceInput!, $name: String!, $gstin: String!, $profile: ProfileDocument!) {
  completeSetup(at: $at, name: $name, gstin: $gstin, profile: $profile) }`
const UPDATE = `mutation($at: PlaceInput!, $name: String!, $profile: ProfileDocument) {
  updateOrganisation(at: $at, values: { name: $name, trade: "" }, mfaPolicy: optional, profile: $profile) }`
const UPDATE_BRANCH = `mutation($at: PlaceInput!, $id: ID!, $values: BranchInput!) { updateBranch(at: $at, id: $id, values: $values) }`
const UNLOCK = `mutation($id: ID!, $locked: Boolean!) { setOrganisationLock(id: $id, locked: $locked) }`
const STEPS = `query($at: PlaceInput!) { onboardingSteps(at: $at) { key status } }`
const TUTORIAL = `mutation($at: PlaceInput!) { finishTutorial(at: $at) }`
const FINISH = `mutation($at: PlaceInput!) { finishOnboarding(at: $at) }`
const PREFIXES = `mutation($at: PlaceInput!, $id: ID!, $invoice: String!, $po: String!, $bill: String!) {
  setBranchPrefixes(at: $at, id: $id, invoice: $invoice, po: $po, bill: $bill) }`
const BANK = `mutation($at: PlaceInput!, $values: PaymentDetailsInput!) { savePaymentDetails(at: $at, values: $values) }`
const DEPARTMENT = `mutation($at: PlaceInput!, $name: String!) { saveDepartment(at: $at, name: $name) }`
const FIELDS = `mutation($at: PlaceInput!) { setEmployeeFields(at: $at, keys: []) }`
const ROLE = `mutation($at: PlaceInput!, $values: RoleInput!) { saveRole(at: $at, values: $values) }`
const EMPLOYEE = `mutation($at: PlaceInput!, $values: NewEmployeeInput!) { addEmployee(at: $at, values: $values) }`
const RULE = `mutation($at: PlaceInput!, $steps: RuleDocument!) {
  saveApprovalRule(at: $at, kind: "journal", name: "Journals", active: true, conditions: [], steps: $steps) }`

const profile = {
  ...EMPTY_PROFILE,
  legalName: "Ponni Mills Private Limited",
  type: "Private limited company",
  email: "office@example.com",
  mobile: "9000000000",
  address: {
    ...EMPTY_PROFILE.address,
    line1: "4 Mill Road",
    city: "Salem",
    stateCode: "33",
    pin: "636001",
  },
  contacts: [{ name: "Ravi", designation: "", mobile: "", email: "" }],
}

type Branch = { id: string; slug: string; code: string; gstin: string | null }
type Step = { key: string; status: string }

let admin: Person
let owner: Person
let requestId = ""
const at = { organisation: "ponni-mills" }
const send = (query: string, variables: object = {}, person = owner) =>
  person.browser.send(query, { at, ...variables })
const run = <Value>(query: string, variables: object = {}) =>
  owner.browser.do<Value>(query, { at, ...variables })
const branches = async () => (await run<{ branches: Branch[] }>(ORGANISATION)).branches
const statusOf = async (key: string) =>
  (await run<Step[]>(STEPS)).find((step) => step.key === key)!.status

beforeAll(async () => {
  admin = await register("Ada Admin", process.env.OWNER_EMAIL)
  owner = await register("Ponni Owner")
  await submitRequest(owner.id, {
    name: "Ponni Mills",
    line1: "4 Mill Road",
    city: "Salem",
    stateCode: "33",
    pin: "636001",
    gstin: "",
    size: "11-50",
    profit: null,
  })
  await superuser(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      "select id from organisation_requests"
    )
    requestId = rows[0].id
  })
  const now = Date.now()
  await approveRequest(
    { id: admin.id, userId: admin.id, mfaAt: now, provedAt: now },
    requestId,
    "Checked"
  )
  // The second step is covered by mfa.test.ts.
  await superuser((client) =>
    client.query(`update organisations set mfa_policy = 'optional'`)
  )
})

describe("the setup of a new organisation", () => {
  it("opens nothing but the setup until it is done", async () => {
    const customer = contactValues("Early Bird")
    const reply = await send(SAVE_CONTACT, { values: customer })
    expect(reply.error?.code).toBe("NOT_ALLOWED")
  })

  it("needs the important details, and locks them", async () => {
    const thin = await send(SETUP, {
      name: "Ponni Mills",
      gstin: "",
      profile: { ...profile, legalName: "" },
    })
    expect(thin.error?.code).toBe("INVALID")
    await run(SETUP, { name: "Ponni Mills", gstin: "", profile })
    const twice = await send(SETUP, { name: "Ponni Mills", gstin: "", profile })
    expect(twice.error?.code).toBe("CONFLICT")

    const renamed = await send(UPDATE, { name: "Other Name" })
    expect(renamed.error?.message).toContain("locked")
    const moved = await send(UPDATE, {
      name: "Ponni Mills",
      profile: { ...profile, pan: "ABCDE1234F" },
    })
    expect(moved.error?.message).toContain("locked")
    const [head] = await branches()
    const gst = await send(UPDATE_BRANCH, {
      id: head.id,
      values: {
        name: "Head office",
        code: head.code,
        stateCode: "33",
        gstin: "33AAPFU0939F1Z2",
      },
    })
    expect(gst.error?.message).toContain("locked")
    // Everything else stays open to change.
    await run(UPDATE, {
      name: "Ponni Mills",
      profile: { ...profile, mobile: "9111111111" },
    })
  })

  it("can be unlocked only by the platform admin", async () => {
    expect((await send(UNLOCK, { id: requestId, locked: false })).error?.code).toBe(
      "NOT_ALLOWED"
    )
    const { turnOnMfa } = await import("./browser")
    await turnOnMfa(admin)
    await admin.browser.do(UNLOCK, { id: requestId, locked: false })
    await run(UPDATE, { name: "Ponni Mills Ltd" })
    await admin.browser.do(UNLOCK, { id: requestId, locked: true })
    expect((await send(UPDATE, { name: "Again" })).error?.message).toContain("locked")
  })
})

describe("the checklist", () => {
  it("starts after the tour, with nothing done", async () => {
    await run(TUTORIAL)
    const steps = await run<Step[]>(STEPS)
    expect(steps.map((step) => step.status)).toEqual(Array(8).fill("pending"))
    expect((await send(FINISH)).error?.message).toContain("Still to do")
  })

  it("marks a step only when the data is there", async () => {
    await run(DEPARTMENT, { name: "Weaving" })
    expect(await statusOf("employeeSetup")).toBe("inProgress")
    await run(FIELDS)
    expect(await statusOf("employeeSetup")).toBe("completed")
    await run(BANK, {
      values: {
        accountName: "Ponni Mills",
        bankName: "State Bank",
        accountNumber: "123456789012",
        ifsc: "SBIN0000123",
        upi: "",
      },
    })
    expect(await statusOf("bank")).toBe("completed")
  })

  it("keeps the number prefixes of two branches apart", async () => {
    await run(
      `mutation($at: PlaceInput!) { addBranch(at: $at, values: { name: "Erode", code: "ERD", stateCode: "33", gstin: "" }) }`
    )
    const [head, erode] = await branches()
    await run(PREFIXES, { id: head.id, invoice: "INV", po: "PO", bill: "BL" })
    expect(await statusOf("invoicePrefix")).toBe("inProgress")
    const same = await send(PREFIXES, { id: erode.id, invoice: "INV", po: "", bill: "" })
    expect(same.error?.field).toBe("invoice")
    const code = await send(PREFIXES, { id: erode.id, invoice: "HO", po: "", bill: "" })
    expect(code.error?.field).toBe("invoice")
    await run(PREFIXES, { id: erode.id, invoice: "ERI", po: "ERP", bill: "ERB" })
    expect(await statusOf("billPrefix")).toBe("completed")
  })

  it("opens everything after all steps, and numbers with the prefix", async () => {
    await run(ROLE, {
      values: {
        name: "Store keeper",
        description: "",
        requiresMfa: false,
        startPage: "",
        permissions: ["item.view"],
      },
    })
    const [head] = await branches()
    await run(EMPLOYEE, {
      values: {
        name: "Selvi",
        email: "",
        phone: "",
        address: "",
        emergencyName: "",
        emergencyPhone: "",
        branchId: head.id,
        jobTitle: "Weaver",
        code: "",
        joinedOn: "2020-01-01",
      },
    })
    await run(RULE, {
      steps: [{ approvers: [{ type: "owner" }], needs: "one", timeLimit: null }],
    })
    await run(FINISH)

    const vendor = await run<string>(SAVE_CONTACT, {
      values: contactValues("Erode Yarns", { isCustomer: false, isVendor: true }),
    })
    const item = await run<string>(SAVE_ITEM, { values: itemValues("YARN") })
    const order = await run<string>(
      `mutation($at: PlaceInput!, $values: DocumentInput!) { saveDocument(at: $at, kind: purchaseOrder, values: $values) }`,
      {
        values: {
          branchId: head.id,
          contactId: vendor,
          date: new Date().toISOString().slice(0, 10),
          dueDate: new Date().toISOString().slice(0, 10),
          placeOfSupply: "33",
          reference: "",
          reverseCharge: false,
          notes: "",
          lines: [lineOf(item, 1, 100)],
        },
      }
    )
    await run(
      `mutation($at: PlaceInput!, $id: ID!) { submitDocument(at: $at, id: $id) }`,
      { id: order }
    )
    const { number } = await run<{ number: string }>(
      `query($at: PlaceInput!, $id: ID!) { document(at: $at, id: $id) { number } }`,
      { id: order }
    )
    expect(number).toMatch(/^PO\/\d{4}\/0001$/)
    const [user] = await authDatabase().select().from(users).where(eq(users.id, owner.id))
    expect(user.email).toBe(owner.email)
  })
})
