import { beforeEach, describe, expect, it } from "vitest"
import { addDays, addMonths, startOfMonth } from "@/shared/dates"
import { join, superuser, TODAY } from "./browser"
import {
  CANCEL,
  CONVERT,
  lineOf,
  NOTE,
  openShop,
  PAY,
  SAVE,
  SUBMIT,
  TN_GSTIN,
  type Shop,
} from "./trade"

const EDIT = `mutation($at: PlaceInput!, $id: ID!, $values: DocumentInput!) { editDocument(at: $at, id: $id, values: $values) }`
const RIGHTS = `query($at: PlaceInput!, $id: ID!) { document(at: $at, id: $id) { editable changeWaiting dueDate notes date } }`
const STOCK = `query($at: PlaceInput!) { items(at: $at, on: "${TODAY}") { rows { code stock } } }`
const REPORT = `query($at: PlaceInput!, $request: ReportInput!) { report(at: $at, request: $request) { tables { rows { kind cells } } } }`
const CLOSE_BOOKS = `mutation($at: PlaceInput!, $through: Day!) { closeBooks(at: $at, through: $through) }`
const HISTORY = `query($at: PlaceInput!, $type: String, $id: ID) { history(at: $at, entityType: $type, entityId: $id) { rows { action changes { field before after } } } }`
const RULE = `mutation($at: PlaceInput!, $kind: String!, $steps: RuleDocument!) { saveApprovalRule(at: $at, kind: $kind, name: "Always", active: true, conditions: [], steps: $steps) }`
const WAITING = `query($at: PlaceInput!) { approvalsWaitingForMe(at: $at) { id kind } }`
const DECIDE = `mutation($at: PlaceInput!, $id: ID!, $approve: Boolean!, $comment: String!) { decideApproval(at: $at, id: $id, approve: $approve, comment: $comment) }`
const TAKE_BACK = `mutation($at: PlaceInput!, $kind: DocumentKind!, $id: ID!) { withdrawDocument(at: $at, kind: $kind, id: $id) }`

const FILE = `mutation($at: PlaceInput!, $gstin: String!, $form: GstForm!, $month: String!, $opening: TaxesInput, $filedOn: Day!, $reference: String!) { markReturnFiled(at: $at, gstin: $gstin, form: $form, month: $month, opening: $opening, filedOn: $filedOn, reference: $reference) }`

const dayBefore = (day: string, days = 1) => addDays(day, -days)

let shop: Shop
beforeEach(async () => {
  shop = await openShop()
})

const run = <T>(query: string, variables: object) =>
  shop.owner.browser.do<T>(query, { at: shop.at, ...variables })
const values = (quantity: number, rate: number, more: object = {}) =>
  shop.values(shop.known.vendor, [lineOf(shop.known.saree, quantity, rate)], more)
const edit = (id: string, change: object) =>
  shop.owner.browser.send(EDIT, { at: shop.at, id, values: change })
const may = (id: string) =>
  run<{
    editable: string | null
    changeWaiting: boolean
    dueDate: string
    notes: string
  }>(RIGHTS, { id })
const stock = async () =>
  (
    await shop.owner.browser.do<{ rows: { code: string; stock: number }[] }>(STOCK, {
      at: { ...shop.at, branch: "chennai" },
    })
  ).rows.find((row) => row.code === "SAREE")!.stock

describe("editing an issued bill", () => {
  it("counts the new figures once in the books, the stock and the reports", async () => {
    const bill = await shop.buy(shop.known.saree, 10, 100_000, { reference: "E-1" })
    const { number } = await shop.document(bill.id)
    expect((await may(bill.id)).editable).toBe("all")

    // Three times, because every change has to clear the one before it.
    for (const [quantity, rate] of [
      [10, 120_000],
      [7, 120_000],
      [12, 90_000],
    ]) {
      expect(
        (await edit(bill.id, values(quantity, rate, { reference: "E-1" }))).data
      ).toEqual({ editDocument: false })
      const after = await shop.document(bill.id)
      expect(after).toMatchObject({ number, status: "open", taxable: quantity * rate })
      expect(await stock()).toBe(quantity * 1000)
      expect(await shop.balance("Inventory")).toBe(quantity * rate)
      expect(await shop.balance("Payables")).toBe(-after.total)
      await shop.checkBooks()
    }

    const request = { from: dayBefore(TODAY, 1), to: TODAY, view: "one" }
    for (const id of ["purchasesByVendor", "purchasesByItem"]) {
      const { tables } = await run<{
        tables: { rows: { kind: string; cells: unknown[] }[] }[]
      }>(REPORT, { request: { id, ...request } })
      const cells = tables[0].rows.find((row) => row.kind === "total")!.cells
      expect(cells.map(String)).toContain(String(12 * 90_000))
    }
  })

  it("can be cancelled afterwards, and leaves nothing behind", async () => {
    const bill = await shop.buy(shop.known.saree, 10, 100_000, { reference: "E-1" })
    await edit(bill.id, values(4, 150_000, { reference: "E-1" }))
    await run(CANCEL, { id: bill.id })
    expect(await stock()).toBe(0)
    expect(await shop.balance("Inventory")).toBe(0)
    expect(await shop.balance("Payables")).toBe(0)
    await shop.checkBooks()
  })

  it("works when part of the goods is sold, but not below what is left", async () => {
    const bill = await shop.buy(shop.known.saree, 10, 100_000, { reference: "E-1" })
    await shop.sell(shop.known.saree, 6, 200_000)
    expect(
      (await edit(bill.id, values(5, 100_000, { reference: "E-1" }))).error?.code
    ).toBe("CONFLICT")
    expect((await shop.document(bill.id)).taxable).toBe(1_000_000)
    expect(
      (await edit(bill.id, values(8, 110_000, { reference: "E-1" }))).error
    ).toBeUndefined()
    expect(await stock()).toBe(2000)
    await shop.checkBooks()
  })

  it("keeps the vendor, the branch, the date and the number, whatever is sent", async () => {
    const bill = await shop.buy(shop.known.saree, 2, 100_000, { reference: "E-1" })
    const before = await may(bill.id)
    const sent = {
      ...values(2, 100_000, { reference: "E-2" }),
      contactId: shop.known.farCustomer,
      branchId: shop.place.branchId("madurai"),
      date: dayBefore(TODAY, 3),
      dueDate: addDays(TODAY, 9),
      notes: "Call first",
    }
    expect((await edit(bill.id, sent)).error).toBeUndefined()
    expect(await may(bill.id)).toEqual({
      ...before,
      dueDate: addDays(TODAY, 9),
      notes: "Call first",
    })
    await superuser(async (client) => {
      const { rows } = await client.query(
        "select contact_id, branch_id, reference, (select count(*)::int from journal_entries where source_id = $1) as entries from documents where id = $1",
        [bill.id]
      )
      expect(rows[0]).toEqual({
        contact_id: shop.known.vendor,
        branch_id: shop.place.branchId("chennai"),
        reference: "E-2",
        // Only words changed, so the books were left alone.
        entries: 1,
      })
    })
    const { rows } = await run<{
      rows: { action: string; changes: { field: string }[] }[]
    }>(HISTORY, { type: "bill", id: bill.id })
    const change = rows.find((row) => row.action === "bill.changed")!
    expect(change.changes.map((entry) => entry.field)).toEqual(
      expect.arrayContaining(["Due", "Vendor's number", "Note"])
    )
  })

  it("locks the amounts once it is paid, reduced, or its days are closed", async () => {
    const amounts = async (id: string) => {
      const { total } = await shop.document(id)
      const reply = await edit(
        id,
        values(9, 500_000, { reference: "X", dueDate: addDays(TODAY, 5) })
      )
      expect(reply.error).toBeUndefined()
      expect((await shop.document(id)).total).toBe(total)
    }
    const paid = await shop.buy(shop.known.saree, 2, 100_000)
    await run(PAY, {
      kind: "paid",
      values: shop.payment(shop.known.vendor, 1000, [
        { documentId: paid.id, amount: 1000 },
      ]),
    })
    expect((await may(paid.id)).editable).toBe("paper")
    await amounts(paid.id)

    const reduced = await shop.buy(shop.known.saree, 2, 100_000)
    const [line] = (await shop.document(reduced.id)).lines
    await run(NOTE, {
      sourceId: reduced.id,
      values: {
        date: TODAY,
        reason: "Torn",
        returnsStock: true,
        lines: [{ lineId: line.id, quantity: 1000 }],
      },
    })
    expect((await may(reduced.id)).editable).toBe("paper")

    const old = await shop.buy(shop.known.saree, 2, 100_000, {
      date: dayBefore(TODAY, 4),
      reference: "OLD",
    })
    await run(CLOSE_BOOKS, { through: dayBefore(TODAY, 3) })
    expect((await may(old.id)).editable).toBe("notes")
    await amounts(old.id)
    expect((await shop.document(old.id)).reference).toBe("OLD")
    await shop.checkBooks()
  })

  it("locks the amounts once its GST month is filed", async () => {
    const month = startOfMonth(addMonths(TODAY, -1))
    const bill = await shop.buy(shop.known.saree, 2, 100_000, {
      date: month,
      reference: "G-1",
    })
    expect((await may(bill.id)).editable).toBe("all")
    for (const form of ["GSTR1", "GSTR3B"])
      await run(FILE, {
        gstin: TN_GSTIN,
        form,
        month: month.slice(0, 7),
        opening: form === "GSTR3B" ? { igst: 0, cgst: 0, sgst: 0 } : null,
        filedOn: TODAY,
        reference: "AA3312260001234",
      })
    expect((await may(bill.id)).editable).toBe("notes")
    await edit(bill.id, values(9, 500_000, { reference: "G-2", notes: "Checked" }))
    expect(await shop.document(bill.id)).toMatchObject({
      taxable: 200_000,
      reference: "G-1",
    })
    expect((await may(bill.id)).notes).toBe("Checked")
    await shop.checkBooks()
  })

  it("made from a goods receipt changes its rates only", async () => {
    const lines = [lineOf(shop.known.saree, 4, 100_000)]
    const receipt = await shop.issue(
      "goodsReceipt",
      shop.values(shop.known.vendor, lines)
    )
    const id = await run<string>(CONVERT, { id: receipt.id })
    await run(SAVE, {
      kind: "bill",
      id,
      values: values(4, 100_000, { reference: "R-1" }),
    })
    await run(SUBMIT, { id })
    expect((await may(id)).editable).toBe("rates")
    expect((await edit(id, values(5, 100_000, { reference: "R-1" }))).error?.code).toBe(
      "CONFLICT"
    )
    expect(
      (await edit(id, values(4, 105_000, { reference: "R-1" }))).error
    ).toBeUndefined()
    expect(await shop.document(id)).toMatchObject({ taxable: 420_000 })
    expect(await shop.balance("Goods received, not billed")).toBe(0)
    expect(await stock()).toBe(4000)
    await shop.checkBooks()
    await run(CANCEL, { id })
    await run(CANCEL, { id: receipt.id })
    expect(await stock()).toBe(0)
    await shop.checkBooks()
  })
})

describe("editing an order", () => {
  it("changes everything until something is made from it", async () => {
    const order = await shop.issue("purchaseOrder", values(3, 100_000))
    const reply = await edit(order.id, values(5, 90_000, { date: dayBefore(TODAY, 1) }))
    expect(reply.data).toEqual({ editDocument: false })
    expect(await shop.document(order.id)).toMatchObject({
      taxable: 450_000,
      status: "open",
    })
    await run(CONVERT, { id: order.id })
    expect((await may(order.id)).editable).toBe("notes")
    await edit(order.id, values(9, 90_000, { notes: "By lorry" }))
    expect(await shop.document(order.id)).toMatchObject({ taxable: 450_000 })
    expect((await may(order.id)).notes).toBe("By lorry")
  })
})

describe("who may edit, and what", () => {
  it("refuses invoices, and people without the right", async () => {
    await shop.buy(shop.known.saree, 5, 100_000)
    const invoice = await shop.sell(shop.known.saree, 1, 200_000)
    expect((await may(invoice.id)).editable).toBeNull()
    const lines = [lineOf(shop.known.saree, 1, 300_000)]
    expect(
      (await edit(invoice.id, shop.values(shop.known.customer, lines))).error?.code
    ).toBe("CONFLICT")
    const bill = await shop.buy(shop.known.saree, 1, 100_000)
    const viewer = await join(shop.place, "Viewer", "chennai")
    const refused = await viewer.browser.send(EDIT, {
      at: shop.at,
      id: bill.id,
      values: values(1, 1),
    })
    expect(refused.error?.code).toBe("NOT_ALLOWED")
  })

  it("lets the database refuse any other way of changing it", async () => {
    const bill = await shop.buy(shop.known.saree, 1, 100_000)
    for (const change of [
      "update documents set total = 1 where id = $1",
      "update documents set revision = revision + 1, number = 'X' where id = $1",
      "update documents set revision = revision + 1, date = date - 1 where id = $1",
      "delete from document_lines where document_id = $1",
    ])
      await superuser(async (client) => {
        await expect(client.query(change, [bill.id])).rejects.toMatchObject({
          code: "KL005",
        })
      })
  })
})

describe("a change that needs approval", () => {
  const steps = [{ approvers: [{ type: "right" }], needs: "one", timeLimit: null }]
  const waiting = async (person: Awaited<ReturnType<typeof join>>) =>
    (await person.browser.do<{ id: string }[]>(WAITING, { at: shop.at }))[0]?.id

  it("counts only when it is approved", async () => {
    const boss = await join(shop.place, "Admin")
    const bill = await shop.buy(shop.known.saree, 2, 100_000, { reference: "A-1" })
    await run(RULE, { kind: "bill", steps })
    const total = (await shop.document(bill.id)).total

    expect((await edit(bill.id, values(3, 100_000, { reference: "A-1" }))).data).toEqual({
      editDocument: true,
    })
    expect((await shop.document(bill.id)).total).toBe(total)
    expect((await may(bill.id)).changeWaiting).toBe(true)
    // One at a time, and it cannot be cancelled in between.
    expect((await edit(bill.id, values(4, 100_000))).error?.code).toBe("CONFLICT")
    expect(
      (await shop.owner.browser.send(CANCEL, { at: shop.at, id: bill.id })).error?.code
    ).toBe("CONFLICT")

    await boss.browser.do(DECIDE, {
      at: shop.at,
      id: await waiting(boss),
      approve: true,
      comment: "Checked",
    })
    expect(await shop.document(bill.id)).toMatchObject({
      taxable: 300_000,
      status: "open",
    })
    expect((await may(bill.id)).changeWaiting).toBe(false)
    expect(await stock()).toBe(3000)
    await shop.checkBooks()

    // Rejected, and taken back: both leave the bill as it is.
    await edit(bill.id, values(9, 100_000, { reference: "A-1" }))
    await boss.browser.do(DECIDE, {
      at: shop.at,
      id: await waiting(boss),
      approve: false,
      comment: "Too much",
    })
    expect(await may(bill.id)).toMatchObject({ changeWaiting: false, editable: "all" })
    await edit(bill.id, values(9, 100_000, { reference: "A-1" }))
    await run(TAKE_BACK, { kind: "bill", id: bill.id })
    expect((await may(bill.id)).changeWaiting).toBe(false)
    expect(await shop.document(bill.id)).toMatchObject({
      taxable: 300_000,
      status: "open",
    })
    await shop.checkBooks()
  })

  it("is refused when the bill was paid in the meantime", async () => {
    const boss = await join(shop.place, "Admin")
    const bill = await shop.buy(shop.known.saree, 2, 100_000, { reference: "A-1" })
    await run(RULE, { kind: "bill", steps })
    await edit(bill.id, values(3, 100_000, { reference: "A-1" }))
    await run(PAY, {
      kind: "paid",
      values: shop.payment(shop.known.vendor, 500, [
        { documentId: bill.id, amount: 500 },
      ]),
    })
    const reply = await boss.browser.send(DECIDE, {
      at: shop.at,
      id: await waiting(boss),
      approve: true,
      comment: "Checked",
    })
    expect(reply.error?.code).toBe("CONFLICT")
    expect((await shop.document(bill.id)).taxable).toBe(200_000)
    await shop.checkBooks()
  })
})
