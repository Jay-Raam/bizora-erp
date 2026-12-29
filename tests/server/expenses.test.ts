import { beforeAll, describe, expect, it } from "vitest"
import { todayInIndia } from "@/shared/dates"
import { handleBill, handleBillUpload } from "@/server/http/bills-handler"
import { APP, join, type Person } from "./browser"
import { openShop, type Shop } from "./trade"

const CATEGORIES = `query($at: PlaceInput!) { expenseCategories(at: $at) { id name } }`
const RECORD = `mutation($at: PlaceInput!, $values: ExpenseInput!) { recordExpense(at: $at, values: $values) { id status } }`
const CLAIM = `mutation($at: PlaceInput!, $values: ClaimInput!) { claimExpense(at: $at, values: $values) { id status } }`
const PAY = `mutation($at: PlaceInput!, $id: ID!, $date: Day!, $paidFromId: ID!) { payExpense(at: $at, id: $id, date: $date, paidFromId: $paidFromId) }`
const CANCEL = `mutation($at: PlaceInput!, $id: ID!) { cancelExpense(at: $at, id: $id) }`
const LIST = `query($at: PlaceInput!) { expenses(at: $at) { total rows { id status payee isClaim } } }`
const MINE = `query($at: PlaceInput!) { myExpenses(at: $at) { rows { id status } } }`
const DECIDE = `mutation($at: PlaceInput!, $id: ID!, $approve: Boolean!, $comment: String!) { decideApproval(at: $at, id: $id, approve: $approve, comment: $comment) }`
const INBOX = `query($at: PlaceInput!) { approvalsWaitingForMe(at: $at) { id title } }`
const HIRE = `mutation($at: PlaceInput!, $values: NewEmployeeInput!) { addEmployee(at: $at, values: $values) }`

const today = todayInIndia()
let shop: Shop
let clerk: Person
let spent: { accountId: string; amount: number; date: string; description: string }

beforeAll(async () => {
  shop = await openShop()
  clerk = await join(shop.place, "Viewer", "chennai", "Kavin Clerk")
  const categories = await shop.owner.browser.do<{ id: string; name: string }[]>(
    CATEGORIES,
    { at: shop.at }
  )
  spent = {
    accountId: categories[0].id,
    amount: 45_000,
    date: today,
    description: "Auto fare",
  }
})

const record = (person = shop.owner) =>
  person.browser.send(RECORD, {
    at: shop.at,
    values: {
      ...spent,
      branchId: shop.place.branchId("chennai"),
      payee: "Auto stand",
      paidFromId: shop.known.bank,
    },
  })

describe("an expense paid at once", () => {
  it("leaves the bank and can be taken back", async () => {
    const before = await shop.balance("Bank")
    const reply = await record()
    expect(reply.error).toBeUndefined()
    const { id } = reply.data!.recordExpense as { id: string }
    expect(await shop.balance("Bank")).toBe(before - 45_000)
    await shop.owner.browser.do(CANCEL, { at: shop.at, id })
    expect(await shop.balance("Bank")).toBe(before)
  })

  it("needs the right", async () => {
    expect((await record(clerk)).error?.code).toBe("NOT_ALLOWED")
  })
})

describe("an employee's claim", () => {
  const claim = (person = clerk) =>
    person.browser.send(CLAIM, { at: shop.at, values: spent })
  const decide = async (approve: boolean) => {
    const waiting = await shop.owner.browser.do<{ id: string; title: string }[]>(INBOX, {
      at: shop.at,
    })
    const request = waiting.find((entry) => entry.title.includes("Kavin"))!
    await shop.owner.browser.do(DECIDE, {
      at: shop.at,
      id: request.id,
      approve,
      comment: approve ? "Checked" : "No bill",
    })
  }
  const stateOf = async (id: string) =>
    (
      await clerk.browser.do<{ rows: { id: string; status: string }[] }>(MINE, {
        at: shop.at,
      })
    ).rows.find((row) => row.id === id)!.status

  it("is refused for someone who is not an employee", async () => {
    expect((await claim()).error).toBeDefined()
  })

  it("is approved, then paid back from the bank", async () => {
    await shop.owner.browser.do(HIRE, {
      at: shop.at,
      values: {
        name: "Kavin Clerk",
        email: clerk.email,
        phone: "",
        address: "7 Lake Road",
        emergencyName: "",
        emergencyPhone: "",
        branchId: shop.place.branchId("chennai"),
        jobTitle: "Assistant",
        code: "",
        joinedOn: "2020-01-01",
      },
    })
    const reply = await claim()
    expect(reply.error).toBeUndefined()
    const { id, status } = reply.data!.claimExpense as { id: string; status: string }
    expect(status).toBe("approval")
    const before = await shop.balance("Bank")
    const payment = { at: shop.at, id, date: today, paidFromId: shop.known.bank }
    const early = await shop.owner.browser.send(PAY, payment)
    expect(early.error?.code).toBe("CONFLICT")

    await decide(true)
    expect(await stateOf(id)).toBe("approved")
    expect(await shop.balance("Bank")).toBe(before)
    // Seeing one's own claims gives no sight of the other expenses.
    expect((await clerk.browser.send(PAY, payment)).error?.code).toBe("NOT_ALLOWED")
    await shop.owner.browser.do(PAY, payment)
    expect(await stateOf(id)).toBe("paid")
    expect(await shop.balance("Bank")).toBe(before - 45_000)
    const { rows } = await shop.owner.browser.do<{
      rows: { id: string; isClaim: boolean }[]
    }>(LIST, { at: shop.at })
    expect(rows.find((row) => row.id === id)?.isClaim).toBe(true)
  })

  it("moves no money when it is refused", async () => {
    const before = await shop.balance("Bank")
    const { id } = (await claim()).data!.claimExpense as { id: string }
    await decide(false)
    expect(await stateOf(id)).toBe("stopped")
    expect(await shop.balance("Bank")).toBe(before)
  })
})

describe("the bill of a claim", () => {
  const PDF = new TextEncoder().encode("%PDF-1.7\na bill from a shop\n%%EOF")
  const headersOf = (person: Person) => ({
    origin: APP,
    "sec-fetch-site": "same-origin",
    "x-keel-request": "1",
    cookie: [...person.browser.cookies]
      .map(([name, value]) => `${name}=${value}`)
      .join("; "),
  })
  const attach = async (person: Person, id: string, content: Uint8Array) => {
    const form = new FormData()
    form.set("organisation", shop.place.slug)
    form.set("file", new File([new Uint8Array(content)], "bill.pdf"))
    const whole = new Response(form)
    return handleBillUpload(
      new Request(`${APP}/api/expenses/${id}/bill`, {
        method: "POST",
        headers: {
          ...headersOf(person),
          "content-type": whole.headers.get("content-type")!,
        },
        body: await whole.arrayBuffer(),
      }),
      id
    )
  }
  const open = (person: Person, id: string) =>
    handleBill(
      new Request(`${APP}/api/expenses/${id}/bill?organisation=${shop.place.slug}`, {
        headers: headersOf(person),
      }),
      id
    )

  it("is attached by the claimant, seen by the approver, and nobody else", async () => {
    const reply = await clerk.browser.send(CLAIM, { at: shop.at, values: spent })
    const { id } = reply.data!.claimExpense as { id: string }
    expect((await open(clerk, id)).status).toBe(404)
    const text = new TextEncoder().encode("<script>alert(1)</script>")
    expect((await attach(clerk, id, text)).status).toBe(400)
    expect((await attach(clerk, id, PDF)).status).toBe(200)

    const got = await open(shop.owner, id)
    expect(got.status).toBe(200)
    expect(got.headers.get("content-disposition")).toContain("attachment")
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(PDF)
    expect((await open(clerk, id)).status).toBe(200)

    const sales = await join(shop.place, "Sales", "chennai")
    expect((await open(sales, id)).status).toBe(404)
    expect((await attach(sales, id, PDF)).status).toBe(404)

    // The approver is told there is a file, and once approved it cannot be swapped.
    const waiting = await shop.owner.browser.do<{ id: string; title: string }[]>(INBOX, {
      at: shop.at,
    })
    const request = waiting.at(-1)!
    const shown = await shop.owner.browser.do<{ attachment: string | null }>(
      `query($at: PlaceInput!, $id: ID!) { approval(at: $at, id: $id) { attachment } }`,
      { at: shop.at, id: request.id }
    )
    expect(shown.attachment).toBe(`/api/expenses/${id}/bill`)
    await shop.owner.browser.do(DECIDE, {
      at: shop.at,
      id: request.id,
      approve: true,
      comment: "Checked",
    })
    const late = await (await attach(clerk, id, PDF)).json()
    expect(late.errors[0].extensions.code).toBe("CONFLICT")
  })
})
