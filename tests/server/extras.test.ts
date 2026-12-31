import { eq } from "drizzle-orm"
import { beforeAll, describe, expect, it } from "vitest"
import { authDatabase } from "@/server/db/client"
import { users } from "@/server/db/schema"
import {
  handleDocumentFile,
  handleDocumentUpload,
} from "@/server/http/document-files-handler"
import { sendDueReminders } from "@/server/modules/reminders/reminders.service"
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
import { contactValues, lineOf, openShop, PAY, SAVE_CONTACT, type Shop } from "./trade"

const EXTRAS = `query($at: PlaceInput!, $id: ID!) { documentExtras(at: $at, id: $id) {
  mayAddFiles files { id name mayRemove } comments { text author } reminders { to automatic } } }`
const COMMENT = `mutation($at: PlaceInput!, $id: ID!, $text: String!) { addDocumentComment(at: $at, id: $id, text: $text) }`
const REMOVE = `mutation($at: PlaceInput!, $id: ID!, $fileId: ID!) { removeDocumentFile(at: $at, id: $id, fileId: $fileId) }`
const REMIND = `mutation($at: PlaceInput!, $id: ID!, $to: String!, $message: String!) { sendPaymentReminder(at: $at, id: $id, to: $to, message: $message) }`
const SETTINGS = `mutation($at: PlaceInput!, $active: Boolean!, $days: [Int!]!, $message: String!) { saveReminderSettings(at: $at, active: $active, days: $days, message: $message) }`

type Extras = {
  mayAddFiles: boolean
  files: { id: string; name: string; mayRemove: boolean }[]
  comments: { text: string; author: string }[]
  reminders: { to: string; automatic: boolean }[]
}

let shop: Shop
let clerk: Person
let viewer: Person
beforeAll(async () => {
  shop = await openShop()
  await shop.buy(shop.known.saree, 50, 100_000)
  clerk = await join(shop.place, "Accountant", "chennai", "Kavin Clerk")
  viewer = await join(shop.place, "Viewer", "chennai", "Vani Viewer")
})

const extras = (id: string, person = shop.owner) =>
  person.browser.do<Extras>(EXTRAS, { at: shop.at, id })
const codeOf = async (
  person: Person,
  query: string,
  variables: object,
  at: object = shop.at
) => (await person.browser.send(query, { at, ...variables })).error?.code

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
)
const headersOf = (person: Person) => ({
  origin: APP,
  "sec-fetch-site": "same-origin",
  "x-keel-request": "1",
  cookie: [...person.browser.cookies]
    .map(([name, value]) => `${name}=${value}`)
    .join("; "),
})
async function upload(
  person: Person,
  id: string,
  content: Uint8Array = PNG,
  slug = shop.place.slug
) {
  const form = new FormData()
  form.set("organisation", slug)
  form.set("file", new File([new Uint8Array(content)], "bill photo.png"))
  return handleDocumentUpload(
    new Request(`${APP}/api/documents/${id}/files`, {
      method: "POST",
      headers: headersOf(person),
      body: form,
    }),
    id
  )
}
const fetchFile = (person: Person, id: string, file: string, slug = shop.place.slug) =>
  handleDocumentFile(
    new Request(`${APP}/api/documents/${id}/files?file=${file}&organisation=${slug}`, {
      headers: headersOf(person),
    }),
    id
  )

describe("files of a document", () => {
  it("are kept encrypted, and opened only by those who may see the document", async () => {
    const { id } = await shop.buy(shop.known.saree, 1, 100_000)
    expect((await upload(clerk, id)).status).toBe(200)
    const [file] = (await extras(id, clerk)).files
    expect(file).toMatchObject({ name: "bill photo.png", mayRemove: true })
    const answer = await fetchFile(clerk, id, file.id)
    expect(answer.headers.get("content-disposition")).toContain("attachment")
    expect(Buffer.from(await answer.arrayBuffer()).equals(PNG)).toBe(true)
    await superuser(async (client) => {
      const { rows } = await client.query(
        "select sealed from document_files where id = $1",
        [file.id]
      )
      expect((rows[0].sealed as Buffer).includes(PNG.subarray(0, 16))).toBe(false)
    })

    // Seeing is not adding or removing.
    expect((await extras(id, viewer)).mayAddFiles).toBe(false)
    expect((await fetchFile(viewer, id, file.id)).status).toBe(200)
    expect((await upload(viewer, id)).status).toBe(403)
    expect(await codeOf(viewer, REMOVE, { id, fileId: file.id })).toBe("NOT_ALLOWED")

    const elsewhere = await join(shop.place, "Accountant", "madurai")
    expect((await fetchFile(elsewhere, id, file.id)).status).toBe(404)
    const other = await createOrganisation()
    expect((await fetchFile(other.owner, id, file.id, other.slug)).status).toBe(404)
    expect((await upload(other.owner, id, PNG, other.slug)).status).toBe(404)

    expect(await codeOf(clerk, REMOVE, { id, fileId: file.id })).toBeUndefined()
    expect((await extras(id)).files).toEqual([])
  })

  it("are photos and PDFs only, and ten at most", async () => {
    const { id } = await shop.buy(shop.known.saree, 1, 100_000)
    expect(
      (await upload(clerk, id, Buffer.from("<script>alert(1)</script>"))).status
    ).toBe(400)
    for (let count = 0; count < 10; count++)
      expect((await upload(clerk, id)).status).toBe(200)
    const eleventh = await upload(clerk, id)
    expect(eleventh.status).not.toBe(200)
    expect(await eleventh.text()).toContain("10 files at most")
  })
})

describe("comments", () => {
  it("are read by everybody who sees the document, and never by others", async () => {
    const { id } = await shop.buy(shop.known.saree, 1, 100_000)
    await viewer.browser.do(COMMENT, { at: shop.at, id, text: "Is this the new rate?" })
    await clerk.browser.do(COMMENT, { at: shop.at, id, text: "Yes, from this month." })
    expect((await extras(id)).comments).toEqual([
      { text: "Yes, from this month.", author: "Kavin Clerk" },
      { text: "Is this the new rate?", author: "Vani Viewer" },
    ])
    expect(await codeOf(clerk, COMMENT, { id, text: "   " })).toBe("INVALID")
    const other = await createOrganisation()
    expect(await codeOf(other.owner, COMMENT, { id, text: "Hello" }, other.at)).toBe(
      "NOT_FOUND"
    )
    expect(await codeOf(other.owner, EXTRAS, { id }, other.at)).toBe("NOT_FOUND")
  })
})

describe("payment reminders", () => {
  const customerWith = (email: string) =>
    shop.owner.browser.do<string>(SAVE_CONTACT, {
      at: shop.at,
      values: contactValues(`Customer ${email}`, { email }),
    })
  const invoice = (contactId: string, dueDate: string) =>
    shop.issue(
      "invoice",
      shop.values(contactId, [lineOf(shop.known.saree, 1, 200_000)], {
        date: addDays(dueDate, -10),
        dueDate,
      })
    )

  it("go to the customer of an invoice that is open, and to no other", async () => {
    const email = newEmail("customer")
    const contactId = await customerWith(email)
    const { id } = await invoice(contactId, addDays(TODAY, -5))
    const values = { id, to: email, message: "Please pay this week." }
    expect(await codeOf(viewer, REMIND, values)).toBe("NOT_ALLOWED")
    expect(await codeOf(clerk, REMIND, values)).toBeUndefined()
    expect(await lastEmail(email)).toMatchObject({
      kind: "payment-reminder",
      late: true,
      open: "₹2,100.00",
      message: "Please pay this week.",
    })
    expect((await extras(id)).reminders).toEqual([{ to: email, automatic: false }])

    const { total } = await shop.document(id)
    await shop.owner.browser.do(PAY, {
      at: shop.at,
      kind: "received",
      values: shop.payment(contactId, total, [{ documentId: id, amount: total }]),
    })
    expect(await codeOf(clerk, REMIND, values)).toBe("CONFLICT")
    const bill = await shop.buy(shop.known.saree, 1, 100_000)
    expect(await codeOf(shop.owner, REMIND, { ...values, id: bill.id })).toBe("CONFLICT")
  })

  it("go out by themselves on the chosen days, once, and only when switched on", async () => {
    const [due, notDue] = [newEmail("due"), newEmail("notdue")]
    const { id } = await invoice(await customerWith(due), addDays(TODAY, -7))
    await invoice(await customerWith(notDue), addDays(TODAY, -4))
    const settings = (more: object) => ({ active: true, days: [7], message: "", ...more })
    expect(await codeOf(clerk, SETTINGS, settings({}))).toBe("NOT_ALLOWED")
    expect(await codeOf(shop.owner, SETTINGS, settings({ days: [] }))).toBe("INVALID")
    expect(await codeOf(shop.owner, SETTINGS, settings({ days: [5] }))).toBe("INVALID")

    await shop.owner.browser.do(SETTINGS, { at: shop.at, ...settings({ active: false }) })
    await sendDueReminders()
    expect(await lastEmail(due)).toBeUndefined()
    await shop.owner.browser.do(SETTINGS, { at: shop.at, ...settings({}) })
    // The job runs many times a day.
    await sendDueReminders()
    await sendDueReminders()
    expect(await lastEmail(due)).toMatchObject({ kind: "payment-reminder" })
    expect(await lastEmail(notDue)).toBeUndefined()
    expect((await extras(id)).reminders).toEqual([{ to: due, automatic: true }])
    await shop.owner.browser.do(SETTINGS, { at: shop.at, ...settings({ active: false }) })
  })
})

describe("a shared demo login", () => {
  it("cannot be taken over, email anybody or leave files behind", async () => {
    const visitor = await join(shop.place, "Accountant", "chennai", "Demo Visitor")
    await authDatabase().update(users).set({ demo: true }).where(eq(users.id, visitor.id))
    const { id } = await shop.sell(shop.known.saree, 1, 200_000)
    const refused = async (query: string, variables: object = {}) => {
      const { error } = await visitor.browser.send(query, variables)
      expect(error?.message).toContain("shared demo login")
    }
    await refused(`mutation { changePassword(next: "some other long password") }`)
    await refused(`mutation { startMfaSetup { uri } }`)
    await refused(`mutation { startPasskey }`)
    await refused(REMIND, { at: shop.at, id, to: newEmail(), message: "" })
    const answer = await upload(visitor, id)
    expect(answer.status).toBe(403)
    expect((await extras(id, visitor)).mayAddFiles).toBe(false)
    // The work itself goes on as for everybody.
    expect(await codeOf(visitor, COMMENT, { id, text: "Hello" })).toBeUndefined()
    expect(
      (
        await shop.issue(
          "invoice",
          shop.values(shop.known.customer, [lineOf(shop.known.stitching, 1, 5_000)]),
          visitor
        )
      ).status
    ).toBe("open")
  })
})
