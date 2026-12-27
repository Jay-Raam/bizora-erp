import { expect } from "vitest"
import { gstinCheckCharacter } from "@/shared/india"
import {
  createOrganisation,
  superuser,
  TODAY,
  type Person,
  type Place,
  type TestOrganisation,
} from "./browser"

/** Short ways to buy, sell and pay in tests. Amounts are in paise and quantities in thousandths. */

export const gstin = (first14: string) => first14 + gstinCheckCharacter(first14)
export const TN_GSTIN = gstin("33AAAAA0000A1Z")

export const SAVE_ITEM = `mutation($at: PlaceInput!, $id: ID, $values: ItemInput!) { saveItem(at: $at, id: $id, values: $values) }`
export const SAVE_CONTACT = `mutation($at: PlaceInput!, $id: ID, $values: ContactInput!) { saveContact(at: $at, id: $id, values: $values) }`
export const SAVE = `mutation($at: PlaceInput!, $kind: DocumentKind!, $id: ID, $values: DocumentInput!) { saveDocument(at: $at, kind: $kind, id: $id, values: $values) }`
export const SUBMIT = `mutation($at: PlaceInput!, $id: ID!) { submitDocument(at: $at, id: $id) }`
export const CANCEL = `mutation($at: PlaceInput!, $id: ID!) { cancelDocument(at: $at, id: $id) }`
export const CONVERT = `mutation($at: PlaceInput!, $id: ID!) { convertDocument(at: $at, id: $id) }`
export const NOTE = `mutation($at: PlaceInput!, $sourceId: ID!, $values: NoteInput!) { createNote(at: $at, sourceId: $sourceId, values: $values) { id status } }`
export const PAY = `mutation($at: PlaceInput!, $kind: PaymentKind!, $values: PaymentInput!) { recordPayment(at: $at, kind: $kind, values: $values) { id status } }`
export const CANCEL_PAYMENT = `mutation($at: PlaceInput!, $id: ID!) { cancelPayment(at: $at, id: $id) }`
export const APPLY = `mutation($at: PlaceInput!, $documentId: ID!, $type: CreditType!, $creditId: ID!, $amount: Paise!) { applyCredit(at: $at, documentId: $documentId, type: $type, creditId: $creditId, amount: $amount) }`
export const ADJUST = `mutation($at: PlaceInput!, $values: AdjustmentInput!) { adjustStock(at: $at, values: $values) { id status } }`
export const SEND = `mutation($at: PlaceInput!, $values: TransferInput!) { sendTransfer(at: $at, values: $values) }`
export const RECEIVE = `mutation($at: PlaceInput!, $id: ID!, $date: Day!) { receiveTransfer(at: $at, id: $id, date: $date) }`
export const CANCEL_TRANSFER = `mutation($at: PlaceInput!, $id: ID!, $date: Day!) { cancelTransfer(at: $at, id: $id, date: $date) }`
export const DOCUMENT = `query($at: PlaceInput!, $id: ID!) { document(at: $at, id: $id) {
  id number kind status total settled taxable cgst sgst igst placeOfSupply reference
  lines { id description quantity left gstRate taxable } settledBy { type linkId amount } madeFrom { id kind status } source { id } } }`
export const DOCUMENTS = `query($at: PlaceInput!, $kind: DocumentKind!, $view: DocumentView, $first: Int, $after: String, $search: String, $sort: DocumentSort, $contactId: ID) {
  documents(at: $at, kind: $kind, view: $view, first: $first, after: $after, search: $search, sort: $sort, contactId: $contactId) { rows { id number total } total open nextCursor } }`

export type Doc = {
  id: string
  number: string | null
  kind: string
  status: string
  total: number
  settled: number
  taxable: number
  cgst: number
  sgst: number
  igst: number
  placeOfSupply: string
  reference: string
  lines: {
    id: string
    description: string
    quantity: number
    left: number
    gstRate: number
    taxable: number
  }[]
  settledBy: { type: string; linkId: string; amount: number }[]
  madeFrom: { id: string; kind: string; status: string }[]
  source: { id: string } | null
}

/** Chennai has a GSTIN, and so has Bengaluru in another state. Madurai shares the one of Chennai. */
export async function openShop() {
  const place = await createOrganisation("Trade Test")
  const { owner, at } = place
  const setBranch = `mutation($at: PlaceInput!, $id: ID!, $values: BranchInput!) { updateBranch(at: $at, id: $id, values: $values) }`
  for (const [slug, name, code] of [
    ["chennai", "Chennai", "CHN"],
    ["madurai", "Madurai", "MDU"],
  ]) {
    await owner.browser.do(setBranch, {
      at,
      id: place.branchId(slug),
      values: { name, code, stateCode: "33", gstin: TN_GSTIN },
    })
  }
  await owner.browser.do(
    `mutation($at: PlaceInput!, $values: BranchInput!) { addBranch(at: $at, values: $values) }`,
    {
      at,
      values: {
        name: "Bengaluru",
        code: "BLR",
        stateCode: "29",
        gstin: gstin("29AAAAA0000A1Z"),
      },
    }
  )
  const { branches } = await owner.browser.do<{
    branches: { id: string; slug: string }[]
  }>(`query($at: PlaceInput!) { organisation(at: $at) { branches { id slug } } }`, { at })
  const branch = (slug: string) => branches.find((entry) => entry.slug === slug)!.id
  return new Shop({ ...place, branchId: branch }, await addBasics(owner, at))
}

async function addBasics(owner: Person, at: Place) {
  const item = (code: string, more: object = {}) =>
    owner.browser.do<string>(SAVE_ITEM, { at, values: itemValues(code, more) })
  const contact = (name: string, more: object = {}) =>
    owner.browser.do<string>(SAVE_CONTACT, { at, values: contactValues(name, more) })
  const money = await owner.browser.do<{ id: string; name: string }[]>(
    `query($at: PlaceInput!) { accountChoices(at: $at, purpose: money) { id name } }`,
    { at }
  )
  const stock = await owner.browser.do<{ id: string; name: string }[]>(
    `query($at: PlaceInput!) { accountChoices(at: $at, purpose: stock) { id name } }`,
    { at }
  )
  return {
    saree: await item("SAREE"),
    cloth: await item("CLOTH", { unit: "m", gstRate: 1800 }),
    stitching: await item("STITCH", { kind: "service", tracksStock: false, hsn: "9988" }),
    customer: await contact("Lakshmi Stores", { gstin: gstin("33BBBBB1111B1Z") }),
    farCustomer: await contact("Kochi Fashions", { stateCode: "32" }),
    vendor: await contact("Erode Mills", {
      isCustomer: false,
      isVendor: true,
      gstin: gstin("33CCCCC2222C1Z"),
    }),
    bank: money.find((account) => account.name === "Bank")!.id,
    differences: stock.find((account) => account.name === "Stock differences")!.id,
  }
}

export const itemValues = (code: string, more: object = {}) => ({
  code,
  name: `${code} item`,
  kind: "goods",
  unit: "pcs",
  hsn: "5407",
  saleRate: 200_000,
  purchaseRate: 100_000,
  tracksStock: true,
  reorderLevel: 0,
  gstRate: 500,
  gstFrom: "2017-07-01",
  ...more,
})

export const contactValues = (name: string, more: object = {}) => ({
  name,
  isCustomer: true,
  isVendor: false,
  gstin: "",
  stateCode: "33",
  address: "1 Main Road",
  email: "",
  phone: "",
  termsDays: 30,
  ...more,
})

export const lineOf = (
  itemId: string | null,
  quantity: number,
  rate: number,
  more: object = {}
) => ({
  itemId,
  accountId: null,
  description: "",
  hsn: "",
  quantity: quantity * 1000,
  rate,
  discount: 0,
  gstRate: 0,
  ...more,
})

let billCount = 0

export class Shop {
  constructor(
    readonly place: TestOrganisation,
    readonly known: Awaited<ReturnType<typeof addBasics>>
  ) {}
  get at() {
    return this.place.at
  }
  get owner() {
    return this.place.owner
  }

  values(contactId: string, lines: object[], more: object = {}) {
    return {
      branchId: this.place.branchId("chennai"),
      contactId,
      date: TODAY,
      dueDate: TODAY,
      placeOfSupply: "33",
      reference: `V-${++billCount}`,
      reverseCharge: false,
      notes: "",
      lines,
      ...more,
    }
  }

  async issue(kind: string, values: object, person = this.owner) {
    const id = await person.browser.do<string>(SAVE, { at: this.at, kind, values })
    const status = await person.browser.do<string>(SUBMIT, { at: this.at, id })
    return { id, status }
  }

  /** Buys goods, so there is something to sell. */
  buy(itemId: string, quantity: number, rate: number, more: object = {}) {
    return this.issue(
      "bill",
      this.values(this.known.vendor, [lineOf(itemId, quantity, rate)], more)
    )
  }
  sell(itemId: string, quantity: number, rate: number, more: object = {}) {
    return this.issue(
      "invoice",
      this.values(this.known.customer, [lineOf(itemId, quantity, rate)], more)
    )
  }

  payment(contactId: string, amount: number, settles: object[], more: object = {}) {
    return {
      branchId: this.place.branchId("chennai"),
      contactId,
      date: TODAY,
      amount,
      accountId: this.known.bank,
      reference: "",
      settles,
      ...more,
    }
  }

  document(id: string, person = this.owner) {
    return person.browser.do<Doc>(DOCUMENT, { at: this.at, id })
  }

  async balance(name: string): Promise<number> {
    const list = await this.owner.browser.do<{ name: string; net: number }[]>(
      `query($at: PlaceInput!, $on: Day!) { accounts(at: $at, on: $on) { name net } }`,
      { at: this.at, on: TODAY }
    )
    return list.find((account) => account.name === name)!.net
  }

  /**
   * The promise of this stage: whatever happened, the books agree with the open invoices, the
   * open bills and the goods on the shelves, in every branch by itself.
   */
  async checkBooks() {
    await superuser(async (client) => {
      const org = `(select id from organisations where slug = '${this.place.slug}')`
      const { rows } = await client.query(`
        with books as (
          select l.branch_id, a.system_key as key, sum(l.debit - l.credit) as net
          from journal_lines l join accounts a on a.id = l.account_id
          where l.org_id = ${org} group by 1, 2
        ), open_documents as (
          select branch_id, sum(case kind when 'invoice' then total - settled when 'creditNote' then settled - total end) as sales,
            sum(case kind when 'bill' then total - settled when 'debitNote' then settled - total end) as purchases
          from documents where org_id = ${org} and status = 'open' group by 1
        ), advances as (
          select branch_id, sum(amount - used) filter (where kind = 'received') as received,
            sum(amount - used) filter (where kind = 'paid') as paid
          from payments where org_id = ${org} and status = 'posted' group by 1
        ), shelves as (
          select branch_id, sum(value) as value from branch_stock where org_id = ${org} group by 1
        ), moved as (
          select branch_id, sum(value) as value from stock_movements where org_id = ${org} group by 1
        )
        select b.name,
          coalesce((select sum(net) from books where branch_id = b.id), 0)::text as whole,
          (coalesce((select net from books where branch_id = b.id and key = 'receivables'), 0)
            - coalesce((select sales from open_documents where branch_id = b.id), 0)
            + coalesce((select received from advances where branch_id = b.id), 0))::text as receivables,
          (coalesce((select net from books where branch_id = b.id and key = 'payables'), 0)
            + coalesce((select purchases from open_documents where branch_id = b.id), 0)
            - coalesce((select paid from advances where branch_id = b.id), 0))::text as payables,
          (coalesce((select net from books where branch_id = b.id and key = 'inventory'), 0)
            - coalesce((select value from shelves where branch_id = b.id), 0))::text as inventory,
          (coalesce((select value from moved where branch_id = b.id), 0)
            - coalesce((select value from shelves where branch_id = b.id), 0))::text as movements
        from branches b where b.org_id = ${org} order by b.name`)
      for (const { name, ...differences } of rows) {
        expect({ name, ...differences }).toEqual({
          name,
          whole: "0",
          receivables: "0",
          payables: "0",
          inventory: "0",
          movements: "0",
        })
      }
      // The totals for each day, which the reports read, are the same as all the lines.
      const days = await client.query(`
        select account_id, date, branch_id, sum(debit) as debit, sum(credit) as credit
        from journal_lines where org_id = ${org} group by 1, 2, 3
        except select account_id, date, branch_id, debit, credit from ledger_days where org_id = ${org}`)
      expect(days.rows).toEqual([])
      const settled = await client.query(`
        select d.number from documents d where d.org_id = ${org} and d.settled <> coalesce((
          select sum(s.amount) from settlements s
          where s.undone_at is null and (s.document_id = d.id or s.note_id = d.id)), 0)`)
      expect(settled.rows).toEqual([])
    })
  }
}
