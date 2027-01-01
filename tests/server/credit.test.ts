import { mkdirSync, writeFileSync } from "node:fs"
import { extractText, getDocumentProxy } from "unpdf"
import { beforeAll, describe, expect, it } from "vitest"
import { handleStatement } from "@/server/http/statements-handler"
import { addDays } from "@/shared/dates"
import {
  APP,
  createOrganisation,
  join,
  lastEmail,
  newEmail,
  superuser,
  TODAY,
  type Person,
} from "./browser"
import {
  contactValues,
  lineOf,
  openShop,
  PAY,
  SAVE,
  SAVE_CONTACT,
  SUBMIT,
  type Shop,
} from "./trade"

const CONTACT = `query($at: PlaceInput!, $id: ID!) { contact(at: $at, id: $id) { creditLimit owesUs } }`
const HISTORY = `query($at: PlaceInput!) { history(at: $at, first: 1) { rows { action label } } }`
const headersOf = ({ browser }: Person) => ({
  origin: APP,
  "sec-fetch-site": "same-origin",
  "x-keel-request": "1",
  "x-real-ip": browser.ip,
  cookie: [...browser.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
})
let shop: Shop
let clerk: Person, viewer: Person
beforeAll(async () => {
  shop = await openShop()
  await shop.buy(shop.known.saree, 50, 100_000)
  clerk = await join(shop.place, "Accountant", "chennai", "Kavin Clerk")
  viewer = await join(shop.place, "Viewer", "chennai", "Vani Viewer")
})

const saveContact = (values: object, id: string | null = null) =>
  shop.owner.browser.send(SAVE_CONTACT, { at: shop.at, id, values })
const customer = async (more: object = {}) =>
  (await saveContact(contactValues("Ravi Traders", more))).data!.saveContact as string
/** One costs ₹2,100 with its GST. */
async function invoice(contactId: string, count: number, branch = "chennai") {
  const id = await shop.owner.browser.do<string>(SAVE, {
    at: shop.at,
    kind: "invoice",
    values: shop.values(contactId, [lineOf(shop.known.stitching, count, 200_000)], {
      branchId: shop.place.branchId(branch),
    }),
  })
  return shop.owner.browser.send(SUBMIT, { at: shop.at, id })
}

describe("the credit limit", () => {
  it("stops the invoice that goes over it, until money came in or the limit is raised", async () => {
    const values = contactValues("Ravi Traders", { creditLimit: 500_000 })
    const id = (await saveContact(values)).data!.saveContact as string
    expect((await invoice(id, 2)).data!.submitDocument).toBe("open")
    const refused = await invoice(id, 1)
    expect(refused.error?.code).toBe("CONFLICT")
    expect(refused.error?.message).toContain(
      "may owe ₹5,000.00 at most. They owe ₹4,200.00 now"
    )
    // An advance that nobody has used yet counts as paid.
    await shop.owner.browser.do(PAY, {
      at: shop.at,
      kind: "received",
      values: shop.payment(id, 150_000, []),
    })
    expect((await invoice(id, 1)).data!.submitDocument).toBe("open")
    expect((await invoice(id, 1)).error?.code).toBe("CONFLICT")
    await saveContact({ ...values, creditLimit: null }, id)
    expect((await invoice(id, 1)).data!.submitDocument).toBe("open")
  })

  it("counts all branches, also for somebody who sees only one", async () => {
    const id = await customer({ creditLimit: 500_000 })
    expect((await invoice(id, 2, "madurai")).data!.submitDocument).toBe("open")
    const draft = await clerk.browser.do<string>(SAVE, {
      at: shop.at,
      kind: "invoice",
      values: shop.values(id, [lineOf(shop.known.stitching, 1, 200_000)]),
    })
    const refused = await clerk.browser.send(SUBMIT, { at: shop.at, id: draft })
    expect(refused.error?.code).toBe("CONFLICT")
  })

  it("is an amount of zero or more, or nothing, and stays when it is left out", async () => {
    expect(
      (await saveContact(contactValues("Bad", { creditLimit: -1 }))).error?.code
    ).toBe("INVALID")
    const id = await customer({ creditLimit: 0 })
    expect((await invoice(id, 1)).error?.code).toBe("CONFLICT")
    // As software does that does not know of it yet.
    await saveContact(contactValues("Ravi and Sons"), id)
    const { contact } = (await shop.owner.browser.send(CONTACT, { at: shop.at, id }))
      .data as { contact: { creditLimit: number | null } }
    expect(contact.creditLimit).toBe(0)
  })

  it("lets only one of two invoices through that are sent at the same moment", async () => {
    const id = await customer({ creditLimit: 300_000 })
    const answers = await Promise.all([invoice(id, 1), invoice(id, 1)])
    expect(answers.filter(({ error }) => error?.code === "CONFLICT")).toHaveLength(1)
  })

  it("tells nothing about a customer of another organisation", async () => {
    const id = await customer()
    await invoice(id, 1)
    const other = await createOrganisation("Other Shop")
    const owesIn = async (slug: string) => {
      let owes = Number.NaN
      await superuser(async (client) => {
        await client.query("begin")
        await client.query(
          "select set_config('app.org_id', (select id::text from organisations where slug = $1), true)",
          [slug]
        )
        const { rows } = await client.query("select customer_owes($1) as owes", [id])
        owes = Number(rows[0].owes)
        await client.query("rollback")
      })
      return owes
    }
    expect(await owesIn(shop.place.slug)).toBe(210_000)
    expect(await owesIn(other.slug)).toBe(0)
  })
})

describe("the statement for a customer", () => {
  const ask = (person: Person, contactId: string, more: object = {}) =>
    handleStatement(
      new Request(`${APP}/api/statements`, {
        method: "POST",
        headers: headersOf(person),
        body: JSON.stringify({
          organisation: shop.place.slug,
          branch: null,
          contactId,
          from: addDays(TODAY, -30),
          to: TODAY,
          ...more,
        }),
      })
    )
  const textOf = async (pdf: Uint8Array) =>
    (await extractText(await getDocumentProxy(pdf), { mergePages: true })).text

  it("is a PDF with each paper, each payment and the balance", async () => {
    const id = await customer({ name: "லட்சுமி Stores" })
    await invoice(id, 2)
    await shop.owner.browser.do(PAY, {
      at: shop.at,
      kind: "received",
      values: shop.payment(id, 150_000, []),
    })
    const answer = await ask(shop.owner, id)
    expect(answer.headers.get("content-type")).toBe("application/pdf")
    const pdf = new Uint8Array(await answer.arrayBuffer())
    mkdirSync(".local/pdf", { recursive: true })
    writeFileSync(".local/pdf/statement.pdf", pdf)
    const text = await textOf(pdf)
    for (const part of ["Statement for", "Opening balance", "Invoice", "₹4,200.00"])
      expect(text).toContain(part)
    expect(text).toContain("₹2,700.00")
  })

  it("is emailed in the name of the company, and that stays in the history", async () => {
    const email = newEmail("customer")
    const id = await customer({ email })
    await invoice(id, 1)
    const sending = { email: { to: email, message: "Please check it." } }
    expect((await ask(shop.owner, id, sending)).status).toBe(200)
    expect(await lastEmail(email)).toMatchObject({
      kind: "statement",
      closing: "₹2,100.00",
      message: "Please check it.",
      replyTo: shop.owner.email,
    })
    const { rows } = await shop.owner.browser.do<{ rows: object[] }>(HISTORY, {
      at: shop.at,
    })
    expect(rows[0]).toEqual({
      action: "contact.statementEmailed",
      label: `Ravi Traders, to ${email}`,
    })
  })

  it("is refused to people without the right, and for anybody else's customer", async () => {
    const id = await customer()
    const email = { to: newEmail("nobody"), message: "" }
    expect((await ask(viewer, id)).status).toBe(403)
    expect((await ask(viewer, id, { email })).status).toBe(403)
    const other = await createOrganisation("Third Shop")
    expect((await ask(other.owner, id, { organisation: other.slug })).status).toBe(404)
    expect((await ask(shop.owner, shop.known.vendor)).status).toBe(404)
    expect(
      (await ask(shop.owner, id, { from: TODAY, to: addDays(TODAY, -1) })).status
    ).toBe(400)
  })
})
