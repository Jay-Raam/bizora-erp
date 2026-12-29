import { beforeAll, describe, expect, it } from "vitest"
import { companyFormSchema, EMPTY_COMPANY } from "@/shared/onboarding/company.schema"
import {
  Browser,
  lastCode,
  lastEmail,
  newEmail,
  PASSWORD,
  register,
  superuser,
  turnOnMfa,
  type Person,
} from "./browser"

const ASK = `mutation($name: String!, $email: String!, $password: String!, $company: CompanyInput) {
  requestRegistration(name: $name, email: $email, password: $password, company: $company) }`
const FINISH = `mutation($code: String!) { finishRegistration(code: $code) }`
const SIGN_IN = `mutation($email: String!, $password: String!) { signInWithPassword(email: $email, password: $password) }`
const LIST = `query($status: RequestStatus, $search: String) { organisationRequests(status: $status, search: $search) { total rows { id company status } } }`
const ONE = `query($id: ID!) { organisationRequest(id: $id) { status profit gstinInUse reason decidedByName } }`
const APPROVE = `mutation($id: ID!) { approveOrganisationRequest(id: $id, remark: "Details checked") }`
const REJECT = `mutation($id: ID!, $reason: String!) { rejectOrganisationRequest(id: $id, reason: $reason) }`
const MINE = `query { myRegistration { status company reason } }`
const AGAIN = `mutation($company: CompanyInput!) { requestOrganisation(company: $company) }`
const CREATE = `mutation($organisation: NewOrganisationInput!, $branch: BranchInput!) { createOrganisation(organisation: $organisation, branch: $branch) }`
const ORGANISATION = `query($at: PlaceInput!) { organisation(at: $at) { name branches { name gstin headOffice } } }`

const company = (name: string, more: object = {}) => ({
  name,
  line1: "12 North Street",
  city: "Salem",
  stateCode: "33",
  pin: "636001",
  gstin: "",
  size: "11-50",
  profit: 250000000,
  ...more,
})

/** Somebody new who asks for a company, up to the code from the email. */
async function ask(name: string, more: object = {}) {
  const browser = new Browser()
  const email = newEmail("founder")
  await browser.do(ASK, {
    name: "Kavya Founder",
    email,
    password: PASSWORD,
    company: company(name, more),
  })
  const waiting = await browser.do<boolean>(FINISH, { code: await lastCode(email) })
  return { browser, email, waiting }
}
const signIn = (email: string) =>
  new Browser().send(SIGN_IN, { email, password: PASSWORD })
const idOf = async (name: string) =>
  (await admin.browser.do<{ rows: { id: string }[] }>(LIST, { search: name })).rows[0].id

let admin: Person

beforeAll(async () => {
  admin = await register("Ada Admin", process.env.OWNER_EMAIL)
})

describe("asking for a company", () => {
  it("opens nothing until it is approved", async () => {
    const { browser, email, waiting } = await ask("Kaveri Silks")
    expect(waiting).toBe(true)
    expect((await browser.send(MINE)).error?.code).toBe("NOT_SIGNED_IN")
    const refused = await signIn(email)
    expect(refused.error?.message).toContain("waiting for approval")
    const wrong = await new Browser().send(SIGN_IN, { email, password: `${PASSWORD}!` })
    // A wrong password learns nothing about the request.
    expect(wrong.error?.message).not.toContain("approval")
  })

  it("shows the requests only to the admin, after the authenticator app", async () => {
    const somebody = await register()
    expect((await somebody.browser.send(LIST)).error?.code).toBe("NOT_ALLOWED")
    expect((await admin.browser.send(LIST)).error?.code).toBe("MFA_REQUIRED")
    await turnOnMfa(admin)
    const list = await admin.browser.do<{ total: number }>(LIST, { status: "pending" })
    expect(list.total).toBe(1)
  })

  it("makes the organisation once, however often Approve is pressed", async () => {
    const { email } = await ask("Vaigai Looms", { gstin: "33AAPFU0939F1Z2" })
    const id = await idOf("Vaigai Looms")
    const replies = await Promise.all([
      admin.browser.send(APPROVE, { id }),
      admin.browser.send(APPROVE, { id }),
    ])
    expect(replies.filter((reply) => !reply.error)).toHaveLength(1)
    expect(replies.find((reply) => reply.error)?.error?.code).toBe("CONFLICT")
    expect(await lastEmail(email)).toMatchObject({ kind: "request-approved" })

    const owner: Person = { browser: new Browser(), email, id: "" }
    await owner.browser.do(SIGN_IN, { email, password: PASSWORD })
    await turnOnMfa(owner)
    const organisation = await owner.browser.do<object>(ORGANISATION, {
      at: { organisation: "vaigai-looms" },
    })
    expect(organisation).toEqual({
      name: "Vaigai Looms",
      branches: [{ name: "Head office", gstin: "33AAPFU0939F1Z2", headOffice: true }],
    })
    const detail = await admin.browser.do<object>(ONE, { id })
    expect(detail).toMatchObject({
      status: "approved",
      profit: 250000000,
      decidedByName: "Ada Admin",
    })
  })

  it("stores the profit encrypted and marks a GSTIN that is in use", async () => {
    await ask("Second Looms", { gstin: "33AAPFU0939F1Z2" })
    const detail = await admin.browser.do<object>(ONE, { id: await idOf("Second Looms") })
    expect(detail).toMatchObject({ gstinInUse: true })
    let stored: Buffer = Buffer.alloc(0)
    await superuser(async (client) => {
      const { rows } = await client.query<{ profit: Buffer }>(
        "select profit from organisation_requests where company = 'Second Looms'"
      )
      stored = rows[0].profit
    })
    expect(stored.includes("250000000")).toBe(false)
  })

  it("lets a rejected person sign in, read why and send it again", async () => {
    const { email } = await ask("Unclear Traders")
    const id = await idOf("Unclear Traders")
    await admin.browser.do(REJECT, { id, reason: "The address is not complete." })
    expect(await lastEmail(email)).toMatchObject({
      kind: "request-rejected",
      reason: "The address is not complete.",
    })
    const browser = new Browser()
    await browser.do(SIGN_IN, { email, password: PASSWORD })
    expect(await browser.do(MINE)).toMatchObject({ status: "rejected" })

    await browser.do(AGAIN, { company: company("Clear Traders") })
    const twice = await browser.send(AGAIN, { company: company("Clear Traders") })
    expect(twice.error?.code).toBe("CONFLICT")
  })

  it("never lets a first organisation be made from inside the app", async () => {
    const somebody = await register()
    const reply = await somebody.browser.send(CREATE, {
      organisation: { name: "Sneaky Mills", trade: "" },
      branch: { name: "Chennai", code: "CHN", stateCode: "33", gstin: "" },
    })
    expect(reply.error?.code).toBe("NOT_ALLOWED")
  })

  it("says everything that is missing at once", () => {
    const result = companyFormSchema.safeParse(EMPTY_COMPANY)
    const fields = result.error?.issues.map((issue) => issue.path[0])
    expect(fields).toEqual(["name", "line1", "city", "stateCode", "pin", "size"])
  })

  it.each([
    ["a wrong GSTIN", { gstin: "33AAAAA0000A1Z0" }],
    ["a short PIN code", { pin: "636" }],
    ["no size", { size: "" }],
    ["a profit in words", { profit: "lots" }],
  ])("refuses %s in the form", (_, change) => {
    const typed = {
      ...EMPTY_COMPANY,
      name: "Kaveri",
      line1: "North Street",
      city: "Salem",
      stateCode: "33",
      pin: "636001",
      size: "1-10",
    }
    expect(companyFormSchema.safeParse(typed).success).toBe(true)
    expect(companyFormSchema.safeParse({ ...typed, ...change }).success).toBe(false)
  })
})
