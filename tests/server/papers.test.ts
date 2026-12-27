import { mkdirSync, writeFileSync } from "node:fs"
import { desc, eq } from "drizzle-orm"
import sharp from "sharp"
import { extractText, getDocumentProxy } from "unpdf"
import { beforeAll, describe, expect, it } from "vitest"
import { authDatabase } from "@/server/db/client"
import { emailOutbox } from "@/server/db/schema"
import { OUTBOX_CONTEXT, type EmailMessage } from "@/server/modules/mail/outbox"
import { writeEmail } from "@/server/modules/mail/templates"
import { listMyOrganisations } from "@/server/modules/organisation/organisation.service"
import { decrypt } from "@/server/security/crypto"
import { handleImage, handleImageUpload } from "@/server/http/images-handler"
import { handlePaper, handlePaperEmail } from "@/server/http/papers-handler"
import {
  isDarkEnough,
  paymentDetailsSchema,
} from "@/shared/documents/document-settings.schema"
import { tonesOf } from "@/server/pdf/trade-document"
import { upiLink, whatsappLink } from "@/shared/documents/paper-sharing"
import {
  APP,
  asDatabaseUser,
  forgetProof,
  GIVE_ROLE,
  INVITE,
  join,
  newEmail,
  PASSWORD,
  type Person,
} from "./browser"
import { lineOf, openShop, type Shop } from "./trade"

const SETTINGS = `query($at: PlaceInput!) { documentSettings(at: $at) { color terms { invoice } payment { accountNumber ifsc } images { kind version width height } } }`
const SAVE_PAPER = `mutation($at: PlaceInput!, $values: PaperInput!) { savePaper(at: $at, values: $values) }`
const SAVE_PAYMENT = `mutation($at: PlaceInput!, $values: PaymentDetailsInput!) { savePaymentDetails(at: $at, values: $values) }`
const REMOVE = `mutation($at: PlaceInput!, $kind: ImageKind!) { removeImage(at: $at, kind: $kind) }`
const HISTORY = `query($at: PlaceInput!) { history(at: $at, first: 5) { rows { action label } } }`

const PAPER = {
  color: "#0a2e90",
  thanks: "Thanks for your business.",
  terms: {
    invoice: "Goods are taken back within 7 days only.",
    quote: "Prices hold for 15 days.",
    purchaseOrder: "Send the goods with the challan.",
  },
  signatoryName: "Olive Owner",
  signatoryTitle: "Director",
}
const PAYMENT = {
  accountName: "Trade Test",
  bankName: "Sample Bank",
  accountNumber: "0000 1234 5678",
  ifsc: "smpl0000123",
  upi: "trade@bank",
}
const ALL = { dueDate: true, payment: true, signature: true, color: true }

const drawing = (width: number, height: number, color = "#c02020") =>
  sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="white"/><path d="M${width * 0.1} ${height * 0.7} C ${width * 0.3} 0, ${width * 0.4} ${height}, ${width * 0.6} ${height * 0.4} S ${width * 0.8} ${height * 0.9}, ${width * 0.9} ${height * 0.3}" stroke="${color}" stroke-width="${height / 12}" fill="none"/></svg>`
    )
  )
const cookieOf = (person: Person) =>
  [...person.browser.cookies].map(([name, value]) => `${name}=${value}`).join("; ")
const headersOf = (person: Person | null) => ({
  origin: APP,
  "sec-fetch-site": "same-origin",
  "x-keel-request": "1",
  ...(person && { cookie: cookieOf(person) }),
})
const codeOf = async (response: Response) =>
  ((await response.json()) as { errors: { extensions: { code: string } }[] }).errors[0]
    .extensions.code

let shop: Shop
let owner: Person
let sales: Person
let invoice: string

async function upload(
  person: Person | null,
  kind: string,
  content: Uint8Array,
  slug = shop.place.slug
) {
  const form = new FormData()
  form.set("organisation", slug)
  form.set("kind", kind)
  form.set("file", new File([new Uint8Array(content)], "picture.png"))
  // As one piece. A stream that is refused halfway makes Node complain later.
  const whole = new Response(form)
  const headers = {
    ...headersOf(person),
    "content-type": whole.headers.get("content-type")!,
  }
  const body = await whole.arrayBuffer()
  return handleImageUpload(
    new Request(`${APP}/api/images`, { method: "POST", headers, body })
  )
}
const look = (person: Person | null, kind: string, version = "") =>
  handleImage(
    new Request(
      `${APP}/api/images/${kind}?organisation=${shop.place.slug}&version=${version}`,
      {
        headers: headersOf(person),
      }
    ),
    kind
  )
const paper = (
  person: Person | null,
  id: string,
  choices: object = ALL,
  more: object = {}
) =>
  handlePaper(
    new Request(`${APP}/api/papers/${id}`, {
      method: "POST",
      headers: { ...headersOf(person), ...more },
      body: JSON.stringify({ organisation: shop.place.slug, choices }),
    }),
    id
  )
async function textOf(response: Response, name?: string) {
  expect(response.headers.get("content-type")).toBe("application/pdf")
  const content = new Uint8Array(await response.arrayBuffer())
  if (name && process.env.PICTURES) {
    mkdirSync(process.env.PICTURES, { recursive: true })
    writeFileSync(`${process.env.PICTURES}/${name}.pdf`, content)
  }
  const { text } = await extractText(await getDocumentProxy(content), {
    mergePages: true,
  })
  return text.replace(/\s+/g, " ")
}

beforeAll(async () => {
  shop = await openShop()
  owner = shop.place.owner
  sales = await join(shop.place, "Sales", "chennai", "Selvi Sales")
  await shop.buy(shop.known.saree, 20, 100_000)
  await owner.browser.do(SAVE_PAPER, { at: shop.at, values: PAPER })
  invoice = (await shop.sell(shop.known.saree, 3, 200_000)).id
})

describe("pictures", () => {
  it("are drawn again without what else was in the file, and only as large as needed", async () => {
    const photo = await drawing(3000, 2400)
      .jpeg()
      .withExif({ IFD0: { Copyright: "secret place" } })
      .toBuffer()
    const response = await upload(owner, "logo", photo)
    expect(response.status).toBe(200)
    const { version } = (await response.json()) as { version: string }
    const shown = await look(sales, "logo", version)
    expect(shown.headers.get("content-type")).toBe("image/png")
    expect(shown.headers.get("cache-control")).toMatch(/^private, max-age/)
    const content = Buffer.from(await shown.arrayBuffer())
    expect(content.includes("secret place")).toBe(false)
    const facts = await sharp(content).metadata()
    expect(facts.format).toBe("png")
    expect(Math.max(facts.width, facts.height)).toBeLessThanOrEqual(512)
    // An old address must not keep a new picture for a month.
    expect((await look(sales, "logo", "old")).headers.get("cache-control")).toBe(
      "no-store"
    )
  })
  it("are refused when they are something else", async () => {
    for (const content of [
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`
      ),
      Buffer.from("%PDF-1.7"),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]),
      Buffer.alloc(2_100_000, 1),
    ])
      expect(await codeOf(await upload(owner, "logo", content))).toBe("INVALID")
  })
  it("belong to one company, and need a session and the right", async () => {
    const png = await drawing(200, 200).png().toBuffer()
    expect((await upload(null, "logo", png)).status).toBe(401)
    expect((await upload(sales, "logo", png)).status).toBe(403)
    expect((await look(null, "logo")).status).toBe(401)
    const stranger = await openShop()
    expect((await upload(stranger.place.owner, "logo", png)).status).toBe(404)
    expect((await look(stranger.place.owner, "logo")).status).toBe(404)
  })
  it("ask who is there before the signature changes, and show it only in the settings", async () => {
    const png = await drawing(900, 300, "#101060").png().toBuffer()
    await forgetProof(owner)
    expect(await codeOf(await upload(owner, "signature", png))).toBe("PROOF_REQUIRED")
    await owner.browser.do(`mutation { proveIdentity(answer: "${PASSWORD}") }`)
    expect((await upload(owner, "signature", png)).status).toBe(200)
    expect((await look(sales, "signature")).status).toBe(403)
    const mine = await look(owner, "signature")
    expect(mine.status).toBe(200)
    expect(mine.headers.get("cache-control")).toBe("no-store")
  })
  it("keep the signature hidden even from the app's own database login", async () => {
    const orgId = await asDatabaseUser(process.env.DATABASE_URL!, async (client) => {
      await client.query("begin")
      await client.query("select set_config('app.user_id', $1, true)", [owner.id])
      const { rows } = await client.query<{ org_id: string }>(
        "select org_id from memberships where user_id = $1",
        [owner.id]
      )
      await client.query("select set_config('app.org_id', $1, true)", [rows[0].org_id])
      const kinds = await client.query<{ kind: string }>(
        "select kind from organisation_images order by kind"
      )
      expect(kinds.rows.map((row) => row.kind)).toEqual(["logo"])
      return rows[0].org_id
    })
    expect(orgId).toBeDefined()
  })
})

describe("the logo elsewhere", () => {
  it("goes into emails about the company, and not into those about the account", async () => {
    await owner.browser.do(INVITE, {
      at: shop.at,
      email: newEmail("guest"),
      roleId: shop.place.roleId("Viewer"),
      branchId: null,
    })
    const [row] = await authDatabase()
      .select()
      .from(emailOutbox)
      .where(eq(emailOutbox.kind, "invite"))
      .orderBy(desc(emailOutbox.id))
      .limit(1)
    const message = JSON.parse(decrypt(row.payload!, OUTBOX_CONTEXT)) as EmailMessage
    const email = writeEmail(message, false, APP)
    expect(email.subject).toMatch(/\| Trade Test$/)
    expect(email.html).toContain('src="cid:logo"')
    const [picture] = email.attachments!
    const facts = await sharp(picture.content).metadata()
    expect([facts.format, facts.width <= 128, facts.height <= 128]).toEqual([
      "png",
      true,
      true,
    ])

    const code = writeEmail(
      { kind: "code", to: "a@example.com", purpose: "sign-in", code: "123456" },
      true,
      APP
    )
    expect(code.subject).toMatch(/\| Bizora$/)
    expect(code.attachments).toBeUndefined()
  })
  it("is known in the list of a person's companies, before one is chosen", async () => {
    const session = { id: "", userId: sales.id, mfaAt: null, provedAt: 0 }
    const [mine] = await listMyOrganisations(session)
    expect(mine.organisation.logo).toMatch(/^[0-9a-f-]{36}$/)
  })
})

describe("settings", () => {
  it("keep payment details behind the right, a proof and the rules of a bank account", async () => {
    const save = (person: Person, values: object) =>
      person.browser.send(SAVE_PAYMENT, { at: shop.at, values })
    expect((await save(sales, PAYMENT)).error?.code).toBe("NOT_ALLOWED")
    expect((await save(owner, { ...PAYMENT, ifsc: "WRONG" })).error?.field).toBe("ifsc")
    expect((await save(owner, { ...PAYMENT, bankName: "" })).error?.field).toBe(
      "bankName"
    )
    await forgetProof(owner)
    expect((await save(owner, PAYMENT)).error?.code).toBe("PROOF_REQUIRED")
    await owner.browser.do(`mutation { proveIdentity(answer: "${PASSWORD}") }`)
    expect((await save(owner, PAYMENT)).error).toBeUndefined()
    const saved = await owner.browser.do<{ payment: object; images: object[] }>(
      SETTINGS,
      {
        at: shop.at,
      }
    )
    expect(saved.payment).toEqual({ accountNumber: "000012345678", ifsc: "SMPL0000123" })
    expect(saved.images).toHaveLength(2)
    const { rows } = await owner.browser.do<{ rows: { action: string }[] }>(HISTORY, {
      at: shop.at,
    })
    expect(rows[0].action).toBe("organisation.payment")
  })
  it("refuse a color on which white text cannot be read", async () => {
    expect(isDarkEnough("#0a2e90")).toBe(true)
    expect(isDarkEnough("#ffe066")).toBe(false)
    const reply = await owner.browser.send(SAVE_PAPER, {
      at: shop.at,
      values: { ...PAPER, color: "#ffe066" },
    })
    expect(reply.error?.field).toBe("color")
  })
  it("allow only UPI, only a bank account, or nothing", () => {
    const none = { accountName: "", bankName: "", accountNumber: "", ifsc: "", upi: "" }
    expect(paymentDetailsSchema.safeParse(none).success).toBe(true)
    expect(paymentDetailsSchema.safeParse({ ...none, upi: "shop@bank" }).success).toBe(
      true
    )
    expect(paymentDetailsSchema.safeParse({ ...none, upi: "shop" }).success).toBe(false)
  })
})

describe("a paper as PDF", () => {
  it("holds everything a tax invoice needs, and what was chosen", async () => {
    const response = await paper(owner, invoice)
    expect(response.headers.get("content-disposition")).toMatch(
      /Invoice%20CHN-\d{4}-0001\.pdf/
    )
    expect(response.headers.get("cache-control")).toBe("no-store")
    const text = await textOf(response, "invoice")
    for (const part of [
      "Tax invoice",
      "Trade Test",
      "GSTIN 33AAAAA0000A1Z",
      "Lakshmi Stores",
      "SAREE item",
      "5407",
      "CGST",
      "SGST",
      "Balance due ₹6,300.00",
      "Six Thousand Three Hundred Rupees Only",
      "Place of supply",
      "Due date",
      "account 000012345678",
      "UPI trade@bank",
      "Scan to pay",
      "Goods are taken back within 7 days only.",
      "Olive Owner",
      "page 1 of 1",
    ])
      expect(text).toContain(part)
  })
  it("leaves out what was not chosen, also in black and white", async () => {
    const text = await textOf(
      await paper(sales, invoice, {
        dueDate: false,
        payment: false,
        signature: false,
        color: false,
      }),
      "invoice-gray"
    )
    expect(text).not.toContain("Due date")
    expect(text).not.toContain("Pay to")
    expect(tonesOf("#0a2e90", false).dark).toBe("#262626")
  })
  it("signs only for people with that right, and writes it down", async () => {
    expect((await paper(sales, invoice)).status).toBe(403)
    await textOf(await paper(owner, invoice))
    const { rows } = await owner.browser.do<{ rows: { action: string }[] }>(HISTORY, {
      at: shop.at,
    })
    expect(rows[0].action).toBe("invoice.signed")
  })
  it("keeps the terms of the day it was issued", async () => {
    await owner.browser.do(SAVE_PAPER, {
      at: shop.at,
      values: { ...PAPER, terms: { ...PAPER.terms, invoice: "New terms." } },
    })
    const old = await textOf(await paper(owner, invoice))
    expect(old).toContain("within 7 days")
    expect(old).not.toContain("New terms.")
  })
  it("works for orders, bills and quotes, each with its own terms", async () => {
    const make = async (kind: string, contact: string) => {
      const lines = [lineOf(shop.known.saree, 2, 150_000)]
      const { id } = await shop.issue(kind, shop.values(contact, lines))
      return textOf(await paper(owner, id, { ...ALL, signature: kind !== "bill" }), kind)
    }
    const order = await make("purchaseOrder", shop.known.vendor)
    expect(order).toContain("Purchase order")
    expect(order).toContain("Ship to")
    expect(order).toContain("Send the goods with the challan.")
    expect(order).not.toContain("Pay to")
    const quote = await make("quote", shop.known.customer)
    expect(quote).toContain("Prices hold for 15 days.")
    expect(quote).toContain("Valid until")
    const bill = await make("bill", shop.known.vendor)
    expect(bill).toContain("Bill from")
    expect(bill).not.toContain("Terms and conditions")
  })
  it("needs a session, our own site, a real paper and the same company", async () => {
    expect((await paper(null, invoice)).status).toBe(401)
    expect(
      (await paper(owner, invoice, ALL, { origin: "https://evil.example" })).status
    ).toBe(403)
    expect((await paper(owner, invoice, { color: "yes" })).status).toBe(400)
    expect((await paper(owner, crypto.randomUUID())).status).toBe(404)
    const purchasing = await join(shop.place, "Purchasing", "chennai")
    expect((await paper(purchasing, invoice)).status).toBe(404)
    await owner.browser.do(GIVE_ROLE, {
      at: shop.at,
      userId: purchasing.id,
      roleId: shop.place.roleId("Viewer"),
      branchId: shop.place.branchId("madurai"),
    })
    expect((await paper(purchasing, invoice, { ...ALL, signature: false })).status).toBe(
      404
    )
  })
  it("says what to do when there is no signature", async () => {
    await owner.browser.do(REMOVE, { at: shop.at, kind: "signature" })
    expect(await codeOf(await paper(owner, invoice))).toBe("CONFLICT")
  })
})

describe("a paper sent to the customer", () => {
  const EMAIL = { to: "accounts@lakshmi.example", message: "Thank you.\nSee attached." }
  const send = (person: Person | null, id: string, email: object = EMAIL, more = {}) =>
    handlePaperEmail(
      new Request(`${APP}/api/papers/${id}/email`, {
        method: "POST",
        headers: { ...headersOf(person), ...more },
        body: JSON.stringify({
          organisation: shop.place.slug,
          choices: { ...ALL, signature: false },
          email,
        }),
      }),
      id
    )
  const waiting = async () => {
    const rows = await authDatabase()
      .select()
      .from(emailOutbox)
      .where(eq(emailOutbox.kind, "paper"))
    return rows.map(
      (row) => JSON.parse(decrypt(row.payload!, OUTBOX_CONTEXT)) as EmailMessage
    )
  }

  it("goes by email with the PDF attached, and is written down", async () => {
    const response = await send(sales, invoice)
    expect(response.status).toBe(200)
    const [message] = await waiting()
    const email = writeEmail(message, false, APP)
    expect(message.to).toBe(EMAIL.to)
    expect(email.subject).toMatch(/^Invoice CHN\/.* \| Trade Test$/)
    expect(email.text).toContain("Thank you.\n\nSee attached.")
    expect(email.replyTo?.address).toContain("@")
    const file = email.attachments!.find(
      (entry) => entry.contentDisposition === "attachment"
    )!
    expect(file.filename).toMatch(/^Invoice CHN-.*\.pdf$/)
    expect(file.content.subarray(0, 5).toString()).toBe("%PDF-")
    const { rows } = await owner.browser.do<{ rows: { action: string }[] }>(HISTORY, {
      at: shop.at,
    })
    expect(rows[0].action).toBe("invoice.emailed")
  })

  it("is refused without the right, a real address, our own site or for a bill", async () => {
    const reader = await join(shop.place, "Viewer", "chennai")
    expect((await send(reader, invoice)).status).toBe(403)
    expect((await send(null, invoice)).status).toBe(401)
    expect((await send(owner, invoice, { ...EMAIL, to: "a@b, c@d.com" })).status).toBe(
      400
    )
    const foreign = { origin: "https://evil.example" }
    expect((await send(owner, invoice, EMAIL, foreign)).status).toBe(403)
    const lines = [lineOf(shop.known.saree, 1, 100_000)]
    const bill = await shop.issue("bill", shop.values(shop.known.vendor, lines))
    expect(await codeOf(await send(owner, bill.id))).toBe("CONFLICT")
    expect(await waiting()).toHaveLength(1)
  })

  it("has links that UPI apps and WhatsApp understand", () => {
    expect(upiLink("trade@bank", "Trade & Co", 630_050, "CHN/1")).toBe(
      "upi://pay?pa=trade@bank&pn=Trade%20%26%20Co&am=6300.50&cu=INR&tn=CHN%2F1"
    )
    expect(whatsappLink("090000 00001", "Hi")).toBe("https://wa.me/919000000001?text=Hi")
    expect(whatsappLink("12", "Hi")).toBe("https://wa.me/?text=Hi")
  })
})
