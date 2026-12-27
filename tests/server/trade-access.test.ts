import { beforeAll, describe, expect, it } from "vitest"
import {
  asDatabaseUser,
  createOrganisation,
  join,
  superuser,
  TODAY,
  type Person,
} from "./browser"
import {
  CANCEL,
  CANCEL_TRANSFER,
  DOCUMENT,
  DOCUMENTS,
  lineOf,
  NOTE,
  openShop,
  PAY,
  RECEIVE,
  SAVE,
  SAVE_CONTACT,
  SAVE_ITEM,
  SEND,
  SUBMIT,
  contactValues,
  itemValues,
  type Shop,
} from "./trade"

let shop: Shop
let invoice: string
let bill: string
beforeAll(async () => {
  shop = await openShop()
  bill = (await shop.buy(shop.known.saree, 50, 100_000)).id
  invoice = (await shop.sell(shop.known.saree, 1, 200_000)).id
})

const RULE = `mutation($at: PlaceInput!, $kind: String!, $name: String!, $active: Boolean!, $conditions: RuleDocument!, $steps: RuleDocument!) {
  saveApprovalRule(at: $at, kind: $kind, name: $name, active: $active, conditions: $conditions, steps: $steps)
}`
const DECIDE = `mutation($at: PlaceInput!, $id: ID!, $approve: Boolean!, $comment: String!) { decideApproval(at: $at, id: $id, approve: $approve, comment: $comment) }`

describe("who may see and do what", () => {
  it("hides everything from another organisation", async () => {
    const other = await createOrganisation("Other Shop")
    const at = other.at
    for (const [query, variables] of [
      [DOCUMENT, { at, id: invoice }],
      [CANCEL, { at, id: invoice }],
      [DOCUMENT, { at: shop.at, id: invoice }],
      [
        `query($at: PlaceInput!, $id: ID!) { contact(at: $at, id: $id) { name } }`,
        { at, id: shop.known.customer },
      ],
      [
        `query($at: PlaceInput!, $id: ID!) { item(at: $at, id: $id) { name } }`,
        { at, id: shop.known.saree },
      ],
      [
        SAVE,
        {
          at,
          kind: "invoice",
          values: {
            ...shop.values(shop.known.customer, [lineOf(shop.known.saree, 1, 1)]),
            branchId: other.branchId("chennai"),
          },
        },
      ],
    ] as const) {
      const reply = await other.owner.browser.send(query, variables)
      expect(reply.error?.code).toBe("NOT_FOUND")
    }
  })

  it("keeps a branch's documents inside the branch", async () => {
    const person = await join(shop.place, "Accountant", "madurai")
    expect(
      (await person.browser.send(DOCUMENT, { at: shop.at, id: invoice })).error?.code
    ).toBe("NOT_FOUND")
    const list = await person.browser.do<{ total: number }>(DOCUMENTS, {
      at: shop.at,
      kind: "invoice",
    })
    expect(list.total).toBe(0)
    const write = await person.browser.send(SAVE, {
      at: shop.at,
      kind: "invoice",
      values: shop.values(shop.known.customer, [lineOf(shop.known.saree, 1, 1)]),
    })
    expect(write.error?.code).toBe("NOT_ALLOWED")
    const pay = await person.browser.send(PAY, {
      at: shop.at,
      kind: "received",
      values: shop.payment(
        shop.known.customer,
        100,
        [{ documentId: invoice, amount: 100 }],
        {
          branchId: shop.place.branchId("madurai"),
        }
      ),
    })
    expect(pay.error?.code).toBe("NOT_FOUND")
  })

  it("does not mix the rights of two branches", async () => {
    // Sales in Chennai and purchasing in Madurai must not add up to purchasing in Chennai.
    const person = await join(shop.place, "Sales", "chennai")
    await shop.owner.browser.do(
      `mutation($at: PlaceInput!, $userId: ID!, $roleId: ID!, $branchId: ID) { giveRole(at: $at, userId: $userId, roleId: $roleId, branchId: $branchId) }`,
      {
        at: shop.at,
        userId: person.id,
        roleId: shop.place.roleId("Purchasing"),
        branchId: shop.place.branchId("madurai"),
      }
    )
    const list = await person.browser.do<{ total: number; open: number }>(DOCUMENTS, {
      at: shop.at,
      kind: "bill",
    })
    expect(list).toMatchObject({ total: 0, open: 0 })
    const tries = [
      [DOCUMENT, { id: bill }],
      [CANCEL, { id: bill }],
      [
        `query($at: PlaceInput!, $documentId: ID!) { credits(at: $at, documentId: $documentId) { id } }`,
        { documentId: bill },
      ],
    ] as const
    for (const [query, variables] of tries) {
      const reply = await person.browser.send(query, { at: shop.at, ...variables })
      expect(["NOT_FOUND", "NOT_ALLOWED"]).toContain(reply.error?.code)
    }
    const write = await person.browser.send(SAVE, {
      at: shop.at,
      kind: "bill",
      values: shop.values(shop.known.vendor, [lineOf(shop.known.saree, 1, 1)]),
    })
    expect(write.error?.code).toBe("NOT_ALLOWED")
  })

  it("lets Sales sell, but not see what goods cost, buy or take money", async () => {
    const person = await join(shop.place, "Sales", "chennai")
    const sale = await shop.issue(
      "invoice",
      shop.values(shop.known.customer, [lineOf(shop.known.saree, 1, 200_000)]),
      person
    )
    expect(sale.status).toBe("open")
    const items = await person.browser.do<{
      rows: { purchaseRate: null; value: null; stock: number }[]
    }>(
      `query($at: PlaceInput!, $on: Day!) { items(at: $at, on: $on, search: "SAREE") { rows { purchaseRate value stock } } }`,
      { at: shop.at, on: TODAY }
    )
    expect(items.rows[0]).toMatchObject({ purchaseRate: null, value: null })
    expect(items.rows[0].stock).toBeGreaterThan(0)
    const refused = [
      [DOCUMENTS, { kind: "bill" }],
      [PAY, { kind: "received", values: shop.payment(shop.known.customer, 1, []) }],
      [SAVE_ITEM, { values: itemValues("NOPE") }],
      [`query($at: PlaceInput!) { moneyAhead(at: $at) { inBank } }`, {}],
    ] as const
    for (const [query, variables] of refused) {
      const reply = await person.browser.send(query, { at: shop.at, ...variables })
      expect(reply.error?.code).toBe("NOT_ALLOWED")
    }
  })

  it("lets a viewer only look", async () => {
    const person = await join(shop.place, "Viewer")
    expect((await shop.document(invoice, person)).id).toBe(invoice)
    for (const [query, variables] of [
      [CANCEL, { id: invoice }],
      [SUBMIT, { id: invoice }],
      [SAVE_CONTACT, { values: contactValues("Nope") }],
      [PAY, { kind: "paid", values: shop.payment(shop.known.vendor, 1, []) }],
    ] as const) {
      const reply = await person.browser.send(query, { at: shop.at, ...variables })
      expect(reply.error?.code).toBe("NOT_ALLOWED")
    }
  })
})

describe("what the browser cannot trick", () => {
  it("refuses impossible quantities, rates, dates and accounts", async () => {
    const { customer, vendor, saree, bank } = shop.known
    const good = lineOf(saree, 1, 1000)
    for (const [kind, contact, line, more] of [
      ["invoice", customer, { ...good, quantity: 0 }, {}],
      ["invoice", customer, { ...good, quantity: -1000 }, {}],
      ["invoice", customer, { ...good, quantity: 0.5 }, {}],
      ["invoice", customer, { ...good, rate: -1 }, {}],
      ["invoice", customer, { ...good, discount: 10_001 }, {}],
      ["invoice", customer, { ...good, rate: Number.MAX_SAFE_INTEGER }, {}],
      [
        "invoice",
        customer,
        { ...good, quantity: 9_999_999_999, rate: 99_99_99_99_999_99 },
        {},
      ],
      ["invoice", customer, good, { date: "2099-01-01", dueDate: "2099-01-01" }],
      ["invoice", customer, good, { placeOfSupply: "99" }],
      ["invoice", vendor, good, {}],
      [
        "invoice",
        customer,
        { ...good, itemId: null, description: "Loose", gstRate: 1234 },
        {},
      ],
      [
        "bill",
        vendor,
        { ...good, itemId: null, description: "Cash", accountId: bank },
        {},
      ],
      ["creditNote", customer, good, {}],
    ] as const) {
      const reply = await shop.owner.browser.send(SAVE, {
        at: shop.at,
        kind,
        values: shop.values(contact, [line], more),
      })
      expect(
        ["INVALID", "NOT_FOUND"],
        JSON.stringify([kind, line, more, reply])
      ).toContain(reply.error?.code)
    }
  })

  it("does not reduce GST after the last day the law allows", async () => {
    const old = await shop.issue(
      "invoice",
      shop.values(shop.known.customer, [lineOf(shop.known.stitching, 1, 100_000)], {
        date: "2024-06-01",
        dueDate: "2024-06-30",
      })
    )
    const [line] = (await shop.document(old.id)).lines
    const reply = await shop.owner.browser.send(NOTE, {
      at: shop.at,
      sourceId: old.id,
      values: {
        date: TODAY,
        reason: "Late",
        returnsStock: false,
        lines: [{ lineId: line.id, quantity: 1000 }],
      },
    })
    expect(reply.error).toMatchObject({ code: "INVALID", field: "date" })
  })

  it("does not let a journal change what the app keeps by itself", async () => {
    const accounts = await shop.owner.browser.do<{ id: string; name: string }[]>(
      `query($at: PlaceInput!, $on: Day!) { accounts(at: $at, on: $on) { id name } }`,
      { at: shop.at, on: TODAY }
    )
    const id = (name: string) => accounts.find((account) => account.name === name)!.id
    const reply = await shop.owner.browser.send(
      `mutation($at: PlaceInput!, $values: JournalInput!) { saveJournal(at: $at, values: $values) }`,
      {
        at: shop.at,
        values: {
          branchId: shop.place.branchId("chennai"),
          date: TODAY,
          memo: "Hide a debt",
          lines: [
            { accountId: id("Receivables"), debit: 0, credit: 500, note: "" },
            { accountId: id("Rent"), debit: 500, credit: 0, note: "" },
          ],
        },
      }
    )
    expect(reply.error?.message).toContain("follows your invoices")
  })
})

describe("the database by itself", () => {
  const asApp = <Result>(
    work: (
      query: (text: string) => Promise<{ rows: Record<string, unknown>[] }>
    ) => Promise<Result>
  ) =>
    asDatabaseUser(process.env.DATABASE_URL!, async (client) => {
      await client.query("begin")
      const orgs = await new Promise<string>((resolve) =>
        superuser(async (admin) => {
          const { rows } = await admin.query(
            "select id from organisations where slug = $1",
            [shop.place.slug]
          )
          resolve(rows[0].id)
        })
      )
      await client.query(
        `select set_config('app.user_id', '${shop.owner.id}', true), set_config('app.org_id', '${orgs}', true), set_config('app.branch_ids', 'all', true)`
      )
      return work((text) => client.query(text))
    })

  it("does not change an issued document, its lines or the stock history", async () => {
    // The same connection can read the invoice, so a refusal below is really a refusal.
    const seen = await asApp((query) =>
      query(`select total from documents where id = '${invoice}'`)
    )
    expect(seen.rows).toHaveLength(1)
    for (const attack of [
      `update documents set total = 1 where id = '${invoice}'`,
      `update documents set date = '2020-01-01' where id = '${invoice}'`,
      `update documents set status = 'draft' where id = '${invoice}'`,
      `update documents set settled = total + 1 where id = '${invoice}'`,
      `delete from documents where id = '${invoice}'`,
      `delete from document_lines where document_id = '${invoice}'`,
      `update document_lines set cost = 0 where document_id = '${invoice}'`,
      `update stock_movements set quantity = 0`,
      `delete from stock_movements`,
      `update branch_stock set quantity = -1`,
      `update payments set amount = 1`,
      `delete from settlements`,
      `truncate documents cascade`,
    ]) {
      await expect(
        asApp((query) => query(attack)),
        attack
      ).rejects.toThrow(/permission denied|cannot be changed|violates|KL0/)
    }
  })

  it("shows nothing without an organisation", async () => {
    await asDatabaseUser(process.env.DATABASE_URL!, async (client) => {
      for (const table of [
        "contacts",
        "items",
        "documents",
        "document_lines",
        "payments",
        "settlements",
        "branch_stock",
        "stock_movements",
        "stock_adjustments",
        "stock_transfers",
      ]) {
        const { rows } = await client.query(`select count(*)::int as count from ${table}`)
        expect(rows[0].count, table).toBe(0)
      }
      expect((await client.query("select * from organisation_branches()")).rows).toEqual(
        []
      )
    })
  })
})

describe("goods between branches", () => {
  const transfer = (to: string, quantity = 2) => ({
    fromBranchId: shop.place.branchId("chennai"),
    toBranchId: shop.place.branchId(to),
    date: TODAY,
    notes: "",
    lines: [{ itemId: shop.known.saree, quantity: quantity * 1000 }],
  })
  const TRANSFER = `query($at: PlaceInput!, $id: ID!) { transfer(at: $at, id: $id) { number status isTaxInvoice tax canReceive canCancel to } }`
  const sendGoods = (person: Person, to: string) =>
    person.browser.do<string>(SEND, { at: shop.at, values: transfer(to) })

  it("needs no tax under one GSTIN, and only the other branch can receive them", async () => {
    const sender = await join(shop.place, "Branch manager", "chennai")
    const receiver = await join(shop.place, "Branch manager", "madurai")
    const id = await sendGoods(sender, "madurai")
    await shop.checkBooks()
    expect(await sender.browser.do(TRANSFER, { at: shop.at, id })).toMatchObject({
      isTaxInvoice: false,
      tax: 0,
      to: "Madurai",
      canReceive: false,
      canCancel: true,
    })
    const receive = { at: shop.at, id, date: TODAY }
    expect((await sender.browser.send(RECEIVE, receive)).error?.code).toBe("NOT_ALLOWED")
    expect((await receiver.browser.send(CANCEL_TRANSFER, receive)).error?.code).toBe(
      "NOT_ALLOWED"
    )
    const replies = await Promise.all([
      receiver.browser.send(RECEIVE, receive),
      receiver.browser.send(RECEIVE, receive),
      sender.browser.send(CANCEL_TRANSFER, receive),
    ])
    expect(replies.filter((reply) => !reply.error)).toHaveLength(1)
    await shop.checkBooks()
    expect(await shop.balance("Between branches")).toBe(0)
  })

  it("is a tax invoice between two GSTINs, with IGST between states", async () => {
    const id = await sendGoods(shop.owner, "bengaluru")
    expect(await shop.owner.browser.do(TRANSFER, { at: shop.at, id })).toMatchObject({
      number: expect.stringMatching(/^CHN\/\d{4}\/T\d{4}$/),
      isTaxInvoice: true,
      tax: 10_000,
    })
    const before = await shop.balance("Input IGST")
    await shop.owner.browser.do(RECEIVE, { at: shop.at, id, date: TODAY })
    expect(await shop.balance("Input IGST")).toBe(before + 10_000)
    expect(await shop.balance("Between branches")).toBe(0)
    await shop.checkBooks()
  })

  it("brings the goods back when it is cancelled", async () => {
    const before = await shop.balance("Inventory")
    const id = await sendGoods(shop.owner, "madurai")
    await shop.owner.browser.do(CANCEL_TRANSFER, { at: shop.at, id, date: TODAY })
    expect(await shop.balance("Inventory")).toBe(before)
    await shop.checkBooks()
  })

  it("lets one branch pay the bill of another", async () => {
    const other = await shop.buy(shop.known.saree, 1, 100_000, {
      branchId: shop.place.branchId("madurai"),
    })
    await shop.owner.browser.do(PAY, {
      at: shop.at,
      kind: "paid",
      values: shop.payment(shop.known.vendor, 105_000, [
        { documentId: other.id, amount: 105_000 },
      ]),
    })
    expect((await shop.document(other.id)).settled).toBe(105_000)
    expect(await shop.balance("Between branches")).toBe(0)
    await shop.checkBooks()
  })
})

describe("approval", () => {
  let approver: Person
  let clerk: Person

  beforeAll(async () => {
    approver = await join(shop.place, "Admin")
    clerk = await join(shop.place, "Accountant", "chennai")
    for (const kind of ["bill", "payment"]) {
      await shop.owner.browser.do(RULE, {
        at: shop.at,
        kind,
        name: `Large ${kind}s`,
        active: true,
        conditions: [{ fact: "amount", is: "above", paise: 500_000 }],
        steps: [
          {
            approvers: [{ type: "person", userId: approver.id }],
            needs: "one",
            timeLimit: null,
          },
        ],
      })
    }
  })

  const waiting = async () => {
    let id = ""
    await superuser(async (client) => {
      const { rows } = await client.query(
        `select r.id from approval_requests r join organisations o on o.id = r.org_id
         where o.slug = $1 and r.status = 'waiting' order by r.id desc limit 1`,
        [shop.place.slug]
      )
      id = rows[0].id
    })
    return id
  }
  const decide = (approve: boolean) =>
    waiting().then((id) =>
      approver.browser.send(DECIDE, { at: shop.at, id, approve, comment: "Checked" })
    )

  it("posts nothing until a large bill is approved", async () => {
    const before = await shop.balance("Inventory")
    const values = shop.values(shop.known.vendor, [lineOf(shop.known.saree, 10, 100_000)])
    const large = await shop.issue("bill", values, clerk)
    expect(large.status).toBe("approval")
    expect(await shop.balance("Inventory")).toBe(before)
    // It cannot be changed while someone looks at it.
    const change = await clerk.browser.send(SAVE, {
      at: shop.at,
      kind: "bill",
      id: large.id,
      values,
    })
    expect(change.error?.code).toBe("CONFLICT")
    expect((await decide(true)).error).toBeUndefined()
    expect((await shop.document(large.id)).status).toBe("open")
    expect(await shop.balance("Inventory")).toBe(before + 1_000_000)
    await shop.checkBooks()
  })

  it("gives a rejected bill back as a draft", async () => {
    const large = await shop.issue(
      "bill",
      shop.values(shop.known.vendor, [lineOf(shop.known.saree, 10, 100_000)]),
      clerk
    )
    await decide(false)
    expect((await shop.document(large.id)).status).toBe("draft")
    await shop.checkBooks()
  })

  it("does not pay a bill twice when it was paid while the payment waited", async () => {
    const [target] = [await shop.buy(shop.known.saree, 4, 100_000)]
    const pay = (amount: number, person: Person) =>
      person.browser.do<{ status: string }>(PAY, {
        at: shop.at,
        kind: "paid",
        values: shop.payment(shop.known.vendor, amount, [
          { documentId: target.id, amount: Math.min(amount, 420_000) },
        ]),
      })
    expect((await pay(600_000, clerk)).status).toBe("approval")
    expect((await pay(420_000, clerk)).status).toBe("posted")
    expect((await decide(true)).error?.code).toBe("CONFLICT")
    await shop.checkBooks()
  })
})

it("pages through invoices without missing or repeating one", async () => {
  for (let count = 0; count < 7; count++)
    await shop.sell(shop.known.stitching, 1, 1000 + count)
  const ids = new Set<string>()
  let after: string | null = null
  let total = 0
  do {
    const page: { rows: { id: string }[]; total: number; nextCursor: string | null } =
      await shop.owner.browser.do(DOCUMENTS, {
        at: shop.at,
        kind: "invoice",
        first: 3,
        after,
        sort: { field: "contact", descending: true },
      })
    page.rows.forEach((row) => ids.add(row.id))
    total = page.total
    after = page.nextCursor
  } while (after)
  expect(ids.size).toBe(total)
})
