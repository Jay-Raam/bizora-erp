import { beforeAll, describe, expect, it } from "vitest"
import { addDays } from "@/shared/dates"
import { createOrganisation, join, superuser, TODAY, type Person } from "./browser"
import {
  CANCEL,
  contactValues,
  gstin,
  lineOf,
  openShop,
  PAY,
  SAVE,
  SAVE_CONTACT,
  SUBMIT,
  type Shop,
} from "./trade"

const BILL = `query($at: PlaceInput!, $id: ID!) { document(at: $at, id: $id) { total settled tdsKind tdsBase tdsRate tds status editable } }`
const EDIT = `mutation($at: PlaceInput!, $id: ID!, $values: DocumentInput!) { editDocument(at: $at, id: $id, values: $values) }`
const CONTACT = `query($at: PlaceInput!, $id: ID!) { contact(at: $at, id: $id) { pan hasPan tdsKind weOwe } }`
const YEAR = `query($at: PlaceInput!, $year: Int!) { tdsYear(at: $at, year: $year) { months { month deducted paid left dueOn kinds { kind code bills tax } } payments { id amount cancelled } } }`
const PAY_TDS = `mutation($at: PlaceInput!, $values: TdsPaymentInput!) { payTds(at: $at, values: $values) }`
const UNDO = `mutation($at: PlaceInput!, $id: ID!) { cancelTdsPayment(at: $at, id: $id) }`
const FILE = `mutation($at: PlaceInput!, $year: Int!, $quarter: Int!) { tdsBillsFile(at: $at, year: $year, quarter: $quarter) }`
const REPORT = `query($at: PlaceInput!, $request: ReportInput!) { report(at: $at, request: $request) { tables { rows { kind cells } } } }`

type Bill = {
  total: number
  settled: number
  tdsKind: string | null
  tdsBase: number
  tdsRate: number
  tds: number
  status: string
  editable: string | null
}
type Year = {
  months: {
    month: string
    deducted: number
    paid: number
    left: number
    kinds: { code: string; bills: number; tax: number }[]
  }[]
  payments: { id: string; amount: number; cancelled: boolean }[]
}
const MONTH = TODAY.slice(0, 7)
const YEAR_NOW =
  Number(TODAY.slice(5, 7)) >= 4 ? +TODAY.slice(0, 4) : +TODAY.slice(0, 4) - 1
const QUARTER = Math.floor(((Number(TODAY.slice(5, 7)) + 8) % 12) / 3) + 1

let shop: Shop
beforeAll(async () => {
  shop = await openShop()
})
const ask = <Value>(query: string, variables: object = {}, person = shop.owner) =>
  person.browser.do<Value>(query, { at: shop.at, ...variables })
const codeOf = async (query: string, variables: object = {}, person = shop.owner) =>
  (await person.browser.send(query, { at: shop.at, ...variables })).error?.code
const vendor = (more: object = {}) =>
  ask<string>(SAVE_CONTACT, {
    values: contactValues("Arun and Partners", {
      isCustomer: false,
      isVendor: true,
      pan: "ABCPK1234F",
      tdsKind: "professional",
      ...more,
    }),
  })
/** A fee of this many rupees, without an item and without GST. */
const fee = (rupees: number) => [
  lineOf(null, 1, rupees * 100, { description: "Audit", gstRate: 0 }),
]
const issue = async (contactId: string, rupees: number, more: object = {}) =>
  (await shop.issue("bill", shop.values(contactId, fee(rupees), more))).id
const bill = (id: string) => ask<Bill>(BILL, { id })
const weOwe = async (id: string) =>
  (await ask<{ weOwe: number }>(CONTACT, { id })).weOwe / 100

/** What the books say of one account, in rupees: credit less debit. */
async function inBooks(key: string) {
  let balance = 0
  await superuser(async (client) => {
    const { rows } = await client.query(
      `select coalesce(sum(l.credit - l.debit), 0)::float8 as balance from journal_lines l
       join accounts a on a.org_id = l.org_id and a.id = l.account_id
       join organisations o on o.id = l.org_id where o.slug = $1 and a.system_key = $2`,
      [shop.place.slug, key]
    )
    balance = rows[0].balance / 100
  })
  return balance
}
const tdsNow = async () => {
  const year = await ask<Year>(YEAR, { year: YEAR_NOW })
  return { ...year, now: year.months.find(({ month }) => month === MONTH) }
}

describe("tax held back from a bill", () => {
  it("makes the vendor get less, and the government the rest", async () => {
    const id = await vendor()
    const before = await inBooks("tds_vendors")
    const owed = await inBooks("payables")
    const document = await issue(id, 60_000)
    expect(await bill(document)).toMatchObject({
      total: 6_000_000,
      settled: 600_000,
      tdsKind: "professional",
      tdsBase: 6_000_000,
      tdsRate: 1000,
      tds: 600_000,
    })
    expect(await weOwe(id)).toBe(54_000)
    expect((await inBooks("tds_vendors")) - before).toBe(6_000)
    expect((await inBooks("payables")) - owed).toBe(54_000)
    // Only the rest can be paid, and then the bill is done.
    const pay = (amount: number) => ({
      kind: "paid",
      values: shop.payment(id, amount, [{ documentId: document, amount }]),
    })
    expect(await codeOf(PAY, pay(6_000_000))).toBe("CONFLICT")
    await ask(PAY, pay(5_400_000))
    expect(await bill(document)).toMatchObject({ settled: 6_000_000 })
    expect(await weOwe(id)).toBe(0)
  })

  it("catches up with the bill that crosses the limit, over all branches", async () => {
    const id = await vendor()
    const first = await issue(id, 40_000, { branchId: shop.place.branchId("madurai") })
    expect(await bill(first)).toMatchObject({ tds: 0, settled: 0 })
    const clerk = await join(shop.place, "Accountant", "chennai", "Kavin")
    const draft = await ask<string>(
      SAVE,
      { kind: "bill", values: shop.values(id, fee(20_000)) },
      clerk
    )
    await ask(SUBMIT, { id: draft }, clerk)
    expect(await bill(draft)).toMatchObject({ tdsBase: 6_000_000, tds: 600_000 })
  })

  it("is worked out again when other bills came in between", async () => {
    const id = await vendor()
    const draft = await ask<string>(SAVE, {
      kind: "bill",
      values: shop.values(id, fee(30_000)),
    })
    expect(await bill(draft)).toMatchObject({ tds: 0 })
    await issue(id, 30_000)
    await ask(SUBMIT, { id: draft })
    expect(await bill(draft)).toMatchObject({ tds: 600_000, settled: 600_000 })
  })

  it("can be left out of one bill, or be of another kind", async () => {
    const id = await vendor()
    expect(await bill(await issue(id, 90_000, { tdsKind: null }))).toMatchObject({
      tdsKind: null,
      tds: 0,
    })
    expect(await bill(await issue(id, 90_000, { tdsKind: "contractor" }))).toMatchObject({
      tdsRate: 100,
      tds: 90_000,
    })
  })

  it("follows a bill that is changed, and goes with one that is cancelled", async () => {
    const id = await vendor()
    const before = await inBooks("tds_vendors")
    const document = await issue(id, 60_000)
    expect((await bill(document)).editable).toBe("all")
    await ask(EDIT, { id: document, values: shop.values(id, fee(80_000)) })
    expect(await bill(document)).toMatchObject({ tds: 800_000, settled: 800_000 })
    expect(await weOwe(id)).toBe(72_000)
    await ask(EDIT, {
      id: document,
      values: shop.values(id, fee(80_000), { tdsKind: null }),
    })
    expect(await bill(document)).toMatchObject({ tds: 0, settled: 0 })
    await ask(EDIT, {
      id: document,
      values: shop.values(id, fee(80_000), { tdsKind: "professional" }),
    })
    expect((await inBooks("tds_vendors")) - before).toBe(8_000)
    await ask(CANCEL, { id: document })
    expect((await inBooks("tds_vendors")) - before).toBe(0)
    expect(await weOwe(id)).toBe(0)
  })

  it("stands in the statement of the vendor, which then fits what is owed", async () => {
    const id = await vendor()
    await issue(id, 60_000)
    const { tables } = await ask<{
      tables: { rows: { kind: string; cells: unknown[] }[] }[]
    }>(REPORT, {
      request: {
        id: "vendorStatement",
        from: addDays(TODAY, -30),
        to: TODAY,
        view: "one",
        contactId: id,
      },
    })
    const { rows } = tables[0]
    expect(rows.some(({ cells }) => cells[1] === "TDS held back")).toBe(true)
    expect(rows.at(-1)!.cells.at(-1)).toBe(5_400_000)
  })

  it("takes the PAN from the GSTIN, and keeps another one encrypted", async () => {
    const id = await vendor({ name: "Without", pan: "" })
    expect(await bill(await issue(id, 60_000))).toMatchObject({ tdsRate: 2000 })
    expect(
      await codeOf(SAVE_CONTACT, { values: contactValues("X", { pan: "ABC" }) })
    ).toBe("INVALID")
    const firm = await vendor({
      name: "Firm",
      pan: "",
      gstin: gstin("33AAACB1234C1Z"),
      tdsKind: "contractor",
    })
    expect(await ask(CONTACT, { id: firm })).toMatchObject({
      pan: "AAACB1234C",
      hasPan: true,
    })
    const own = await vendor()
    const viewer = await join(shop.place, "Viewer", "chennai", "Vani")
    expect(await ask(CONTACT, { id: own }, viewer)).toMatchObject({
      pan: null,
      hasPan: true,
    })
    await superuser(async (client) => {
      const { rows } = await client.query(
        "select c::text as row, pan from contacts c where id = $1",
        [own]
      )
      expect(rows[0].row).not.toContain("ABCPK1234F")
      expect(rows[0].pan.toString("latin1")).not.toContain("ABCPK")
    })
  })
})

describe("paying the tax to the government", () => {
  const payment = (amount: number, more: object = {}) => ({
    values: {
      month: MONTH,
      amount: amount * 100,
      date: TODAY,
      branchId: shop.place.branchId("chennai"),
      accountId: shop.known.bank,
      bsrCode: "0510308",
      challan: "00123",
      ...more,
    },
  })

  it("clears what is open of the month, in parts, and never more", async () => {
    await issue(await vendor({ name: "In Madurai" }), 60_000, {
      branchId: shop.place.branchId("madurai"),
    })
    const start = (await tdsNow()).now!
    expect(start.left).toBe(start.deducted)
    expect(start.left / 100).toBe(await inBooks("tds_vendors"))
    const all = start.left / 100
    expect(await codeOf(PAY_TDS, payment(all + 1))).toBe("INVALID")
    expect(await codeOf(PAY_TDS, payment(1, { bsrCode: "12" }))).toBe("INVALID")
    await ask(PAY_TDS, payment(1_000))
    const id = await ask<string>(PAY_TDS, payment(all - 1_000))
    expect((await tdsNow()).now).toMatchObject({ left: 0, paid: start.deducted })
    expect(await inBooks("tds_vendors")).toBe(0)
    expect(await codeOf(PAY_TDS, payment(1))).toBe("INVALID")
    await ask(UNDO, { id })
    expect(await codeOf(UNDO, { id })).toBe("NOT_FOUND")
    expect((await tdsNow()).now!.left / 100).toBe(all - 1_000)
    expect(await inBooks("tds_vendors")).toBe(all - 1_000)
  })

  it("lets only one of two payments through that do not fit together", async () => {
    const { left } = (await tdsNow()).now!
    const answers = await Promise.all(
      [1, 2].map(() => codeOf(PAY_TDS, payment(left / 100)))
    )
    expect(answers.toSorted()).toEqual(["INVALID", undefined])
  })

  it("gives a file with each bill, for people with the right only", async () => {
    const file = await ask<string>(FILE, { year: YEAR_NOW, quarter: QUARTER })
    expect(file).toContain("ABCPK1234F")
    expect(file).toContain("PANNOTAVBL")
    expect(file).toContain("1027")
    expect(file).toContain("0510308")
    const people: [Person, object][] = [
      [await join(shop.place, "Viewer", "chennai", "Vani Two"), shop.at],
      [await join(shop.place, "Branch manager", "chennai", "Mani"), shop.at],
      [(await createOrganisation("Other")).owner, shop.at],
    ]
    for (const [person, at] of people)
      for (const [query, variables] of [
        [YEAR, { year: YEAR_NOW }],
        [FILE, { year: YEAR_NOW, quarter: QUARTER }],
        [PAY_TDS, payment(1)],
      ] as const)
        expect(["NOT_ALLOWED", "NOT_FOUND"]).toContain(
          await codeOf(query, { ...variables, at }, person)
        )
  })
})
