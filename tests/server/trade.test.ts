import { beforeAll, describe, expect, it } from "vitest"
import { TODAY } from "./browser"
import {
  ADJUST,
  APPLY,
  CANCEL,
  CANCEL_PAYMENT,
  CONVERT,
  contactValues,
  gstin,
  itemValues,
  lineOf,
  NOTE,
  openShop,
  PAY,
  SAVE,
  SAVE_CONTACT,
  SAVE_ITEM,
  SUBMIT,
  type Shop,
} from "./trade"

let shop: Shop
beforeAll(async () => {
  shop = await openShop()
})

const newItem = (code: string, more: object = {}) =>
  shop.owner.browser.do<string>(SAVE_ITEM, {
    at: shop.at,
    values: itemValues(code, more),
  })
const send = (query: string, variables: object) =>
  shop.owner.browser.send(query, { at: shop.at, ...variables })

describe("buying and selling", () => {
  it("carries goods and money through the books", async () => {
    const item = await newItem("FLOW")
    await shop.buy(item, 10, 100_000)
    await shop.checkBooks()
    expect(await shop.balance("Inventory")).toBe(1_000_000)
    expect(await shop.balance("Input CGST")).toBe(25_000)

    const sale = await shop.sell(item, 4, 200_000)
    expect(sale.status).toBe("open")
    const invoice = await shop.document(sale.id)
    expect(invoice).toMatchObject({
      number: expect.stringMatching(/^CHN\/\d{4}\/\d{4}$/),
      taxable: 800_000,
      cgst: 20_000,
      sgst: 20_000,
      igst: 0,
      total: 840_000,
    })
    expect(await shop.balance("Cost of goods sold")).toBe(400_000)
    await shop.checkBooks()

    const paid = await shop.owner.browser.do<{ id: string }>(PAY, {
      at: shop.at,
      kind: "received",
      values: shop.payment(shop.known.customer, 900_000, [
        { documentId: sale.id, amount: 840_000 },
      ]),
    })
    expect(await shop.document(sale.id)).toMatchObject({ settled: 840_000 })
    await shop.checkBooks()

    // The ₹600 left over is an advance, which the next invoice can use.
    const next = await shop.sell(item, 1, 200_000)
    const use = { documentId: next.id, type: "payment", creditId: paid.id }
    expect((await send(APPLY, { ...use, amount: 60_001 })).error?.code).toBe("CONFLICT")
    await shop.owner.browser.do(APPLY, { at: shop.at, ...use, amount: 60_000 })
    expect(await shop.document(next.id)).toMatchObject({ settled: 60_000 })
    await shop.checkBooks()

    // A bounced payment opens both invoices again.
    await shop.owner.browser.do(CANCEL_PAYMENT, { at: shop.at, id: paid.id })
    expect((await shop.document(sale.id)).settled).toBe(0)
    expect((await shop.document(next.id)).settled).toBe(0)
    await shop.checkBooks()
  })

  it("uses IGST for a customer in another state, whatever the browser says", async () => {
    const item = await newItem("IGST")
    await shop.buy(item, 1, 100_000)
    const sale = await shop.issue(
      "invoice",
      shop.values(shop.known.farCustomer, [lineOf(item, 1, 200_000, { gstRate: 0 })], {
        placeOfSupply: "32",
      })
    )
    expect(await shop.document(sale.id)).toMatchObject({ cgst: 0, sgst: 0, igst: 10_000 })
  })

  it("does not sell goods that are not there", async () => {
    const item = await newItem("EMPTY")
    const id = await shop.owner.browser.do<string>(SAVE, {
      at: shop.at,
      kind: "invoice",
      values: shop.values(shop.known.customer, [lineOf(item, 1, 200_000)]),
    })
    const reply = await send(SUBMIT, { id })
    expect(reply.error?.message).toContain("Not enough stock")
    expect((await shop.document(id)).status).toBe("draft")
  })

  it("gives a rate change to new documents only", async () => {
    const item = await newItem("RATE", { gstRate: 1200, gstFrom: "2020-01-01" })
    await shop.owner.browser.do(SAVE_ITEM, {
      at: shop.at,
      id: item,
      values: itemValues("RATE", { gstRate: 500, gstFrom: "2025-09-22" }),
    })
    const draft = (date: string) =>
      shop.owner.browser.do<string>(SAVE, {
        at: shop.at,
        kind: "invoice",
        values: shop.values(shop.known.customer, [lineOf(item, 1, 100_000)], { date }),
      })
    const [before, after] = [await draft("2025-09-21"), await draft("2025-09-22")]
    expect((await shop.document(before)).lines[0].gstRate).toBe(1200)
    expect((await shop.document(after)).lines[0].gstRate).toBe(500)
  })

  it("refuses to issue a draft whose GST has changed meanwhile", async () => {
    const item = await newItem("STALE", {
      kind: "service",
      tracksStock: false,
      hsn: "9988",
    })
    const values = shop.values(shop.known.customer, [lineOf(item, 1, 100_000)])
    const id = await shop.owner.browser.do<string>(SAVE, {
      at: shop.at,
      kind: "invoice",
      values,
    })
    await shop.owner.browser.do(SAVE_ITEM, {
      at: shop.at,
      id: item,
      values: itemValues("STALE", {
        kind: "service",
        tracksStock: false,
        hsn: "9988",
        gstRate: 1800,
        gstFrom: TODAY,
      }),
    })
    expect((await send(SUBMIT, { id })).error?.message).toContain("GST for this changed")
    await shop.owner.browser.do(SAVE, { at: shop.at, kind: "invoice", id, values })
    expect(await shop.owner.browser.do(SUBMIT, { at: shop.at, id })).toBe("open")
  })

  it("does not enter the same bill twice", async () => {
    const values = shop.values(shop.known.vendor, [lineOf(shop.known.cloth, 1, 50_000)], {
      reference: "SAME-1",
    })
    await shop.issue("bill", values)
    const reply = await send(SAVE, { kind: "bill", values })
    expect(reply.error).toMatchObject({ code: "CONFLICT", field: "reference" })
  })

  it("adds GST that cannot be claimed to the cost, and charges none without a GSTIN", async () => {
    const at = shop.at
    await shop.owner.browser.do(
      `mutation($at: PlaceInput!, $values: BranchInput!) { addBranch(at: $at, values: $values) }`,
      { at, values: { name: "Salem", code: "SLM", stateCode: "33", gstin: "" } }
    )
    const { branches } = await shop.owner.browser.do<{
      branches: { id: string; slug: string }[]
    }>(`query($at: PlaceInput!) { organisation(at: $at) { branches { id slug } } }`, {
      at,
    })
    const branchId = branches.find((branch) => branch.slug === "salem")!.id
    const item = await newItem("SMALL")
    const before = await shop.balance("Input CGST")
    await shop.buy(item, 1, 100_000, { branchId })
    expect(await shop.balance("Input CGST")).toBe(before)
    const sale = await shop.sell(item, 1, 200_000, { branchId })
    expect(await shop.document(sale.id)).toMatchObject({ total: 200_000, cgst: 0 })
    await shop.checkBooks()
  })

  it("owes the GST of a reverse charge to the government, not to the vendor", async () => {
    const before = await shop.balance("GST payable under reverse charge")
    const unregistered = await shop.owner.browser.do<string>(SAVE_CONTACT, {
      at: shop.at,
      values: contactValues("Village lorry", { isCustomer: false, isVendor: true }),
    })
    const bill = await shop.issue(
      "bill",
      shop.values(unregistered, [lineOf(shop.known.stitching, 1, 100_000)], {
        reverseCharge: true,
      })
    )
    expect(await shop.document(bill.id)).toMatchObject({ total: 100_000, cgst: 2_500 })
    expect(await shop.balance("GST payable under reverse charge")).toBe(before - 5_000)
    await shop.checkBooks()
  })
})

describe("credit notes, debit notes and cancelling", () => {
  it("takes back an invoice in parts, exactly to the last paisa", async () => {
    const item = await newItem("PARTS")
    await shop.buy(item, 3, 33_333)
    const sale = await shop.sell(item, 3, 33_333)
    const invoice = await shop.document(sale.id)
    const lineId = invoice.lines[0].id
    const takeBack = (quantity: number) =>
      send(NOTE, {
        sourceId: sale.id,
        values: {
          date: TODAY,
          reason: "Damaged",
          returnsStock: true,
          lines: [{ lineId, quantity }],
        },
      })
    let total = 0
    for (let piece = 0; piece < 3; piece++) {
      const { id } = (await takeBack(1000)).data!.createNote as { id: string }
      total += (await shop.document(id)).total
      await shop.checkBooks()
    }
    expect(total).toBe(invoice.total)
    expect((await shop.document(sale.id)).settled).toBe(invoice.total)
    expect((await takeBack(1)).error?.message).toContain("Only 0")
  })

  it("keeps the rest of a note for another invoice, once the first is paid", async () => {
    const item = await newItem("REST")
    await shop.buy(item, 5, 100_000)
    const [first, second] = [
      await shop.sell(item, 1, 200_000),
      await shop.sell(item, 1, 200_000),
    ]
    await shop.owner.browser.do(PAY, {
      at: shop.at,
      kind: "received",
      values: shop.payment(shop.known.customer, 210_000, [
        { documentId: first.id, amount: 210_000 },
      ]),
    })
    const [line] = (await shop.document(first.id)).lines
    const note = await shop.owner.browser.do<{ id: string }>(NOTE, {
      at: shop.at,
      sourceId: first.id,
      values: {
        date: TODAY,
        reason: "Returned",
        returnsStock: true,
        lines: [{ lineId: line.id, quantity: 1000 }],
      },
    })
    expect((await shop.document(note.id)).settled).toBe(0)
    await shop.owner.browser.do(APPLY, {
      at: shop.at,
      documentId: second.id,
      type: "note",
      creditId: note.id,
      amount: 210_000,
    })
    expect((await shop.document(second.id)).settled).toBe(210_000)
    await shop.checkBooks()

    // Cancelling the note opens the second invoice again and takes the goods back out.
    await shop.owner.browser.do(CANCEL, { at: shop.at, id: note.id })
    expect((await shop.document(second.id)).settled).toBe(0)
    await shop.checkBooks()
  })

  it("returns goods to a vendor after their average cost has changed", async () => {
    const item = await newItem("RETURN")
    const dear = await shop.buy(item, 2, 300_000)
    await shop.sell(item, 1, 400_000)
    await shop.buy(item, 1, 10_000)
    const [line] = (await shop.document(dear.id)).lines
    await shop.owner.browser.do(NOTE, {
      at: shop.at,
      sourceId: dear.id,
      values: {
        date: TODAY,
        reason: "Torn",
        returnsStock: true,
        lines: [{ lineId: line.id, quantity: 2000 }],
      },
    })
    // All goods are gone, so no value may stay behind either.
    await shop.checkBooks()
  })

  it("cancels an invoice and puts the goods back at the same cost", async () => {
    const item = await newItem("CANCEL")
    await shop.buy(item, 3, 100_000)
    const before = await shop.balance("Inventory")
    const sale = await shop.sell(item, 2, 200_000)
    await shop.owner.browser.do(CANCEL, { at: shop.at, id: sale.id })
    expect(await shop.balance("Inventory")).toBe(before)
    expect((await send(CANCEL, { id: sale.id })).error?.code).toBe("CONFLICT")
    await shop.checkBooks()
  })

  it("does not cancel a bill whose goods are sold, or one that is paid", async () => {
    const item = await newItem("GONE")
    const bill = await shop.buy(item, 1, 100_000)
    const sale = await shop.sell(item, 1, 200_000)
    expect((await send(CANCEL, { id: bill.id })).error?.message).toContain(
      "Not enough stock"
    )
    await shop.owner.browser.do(PAY, {
      at: shop.at,
      kind: "received",
      values: shop.payment(shop.known.customer, 1000, [
        { documentId: sale.id, amount: 1000 },
      ]),
    })
    expect((await send(CANCEL, { id: sale.id })).error?.message).toContain("already paid")
    await shop.checkBooks()
  })

  it("makes one invoice from a quote", async () => {
    const quote = await shop.issue(
      "quote",
      shop.values(shop.known.customer, [lineOf(shop.known.stitching, 2, 50_000)])
    )
    const draft = await shop.owner.browser.do<string>(CONVERT, {
      at: shop.at,
      id: quote.id,
    })
    expect((await send(CONVERT, { id: quote.id })).error?.code).toBe("CONFLICT")
    await shop.owner.browser.do(SUBMIT, { at: shop.at, id: draft })
    expect(await shop.document(quote.id)).toMatchObject({
      status: "closed",
      madeFrom: [{ id: draft }],
    })
    expect((await shop.document(draft)).source).toEqual({ id: quote.id })
  })
})

describe("at the same moment", () => {
  it("sells the last piece once", async () => {
    const item = await newItem("LAST")
    await shop.buy(item, 1, 100_000)
    const drafts = []
    for (let count = 0; count < 4; count++) {
      drafts.push(
        await shop.owner.browser.do<string>(SAVE, {
          at: shop.at,
          kind: "invoice",
          values: shop.values(shop.known.customer, [lineOf(item, 1, 200_000)]),
        })
      )
    }
    const replies = await Promise.all(drafts.map((id) => send(SUBMIT, { id })))
    expect(replies.filter((reply) => !reply.error)).toHaveLength(1)
    await shop.checkBooks()
  })

  it("never pays an invoice twice", async () => {
    const item = await newItem("TWICE")
    await shop.buy(item, 1, 100_000)
    const sale = await shop.sell(item, 1, 200_000)
    const values = shop.payment(shop.known.customer, 210_000, [
      { documentId: sale.id, amount: 210_000 },
    ])
    const replies = await Promise.all(
      Array.from({ length: 5 }, () => send(PAY, { kind: "received", values }))
    )
    expect(replies.filter((reply) => !reply.error)).toHaveLength(1)
    await shop.checkBooks()
  })

  it("does not wait in a circle when payments cover the same invoices in another order", async () => {
    const item = await newItem("CIRCLE")
    await shop.buy(item, 2, 100_000)
    const [one, two] = [
      await shop.sell(item, 1, 200_000),
      await shop.sell(item, 1, 200_000),
    ]
    const part = (documentId: string) => ({ documentId, amount: 10_000 })
    const pay = (settles: object[]) =>
      send(PAY, {
        kind: "received",
        values: shop.payment(shop.known.customer, 20_000, settles),
      })
    const replies = await Promise.all([
      pay([part(one.id), part(two.id)]),
      pay([part(two.id), part(one.id)]),
      pay([part(one.id), part(two.id)]),
      pay([part(two.id), part(one.id)]),
    ])
    expect(replies.map((reply) => reply.error)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ])
    expect((await shop.document(one.id)).settled).toBe(40_000)
    await shop.checkBooks()
  })
})

describe("stock corrections", () => {
  it("adds and takes away goods, and the books follow", async () => {
    const [item, other] = [await newItem("COUNT"), await newItem("COUNT2")]
    await shop.buy(item, 10, 100_000)
    await shop.owner.browser.do(ADJUST, {
      at: shop.at,
      values: {
        branchId: shop.place.branchId("chennai"),
        date: TODAY,
        reason: "Yearly count",
        accountId: shop.known.differences,
        lines: [
          { itemId: item, quantity: -3000, unitCost: 0 },
          { itemId: other, quantity: 5000, unitCost: 2000 },
        ],
      },
    })
    await shop.checkBooks()
  })
  it("keeps the app's own accounts out of the way", async () => {
    const reply = await send(ADJUST, {
      values: {
        branchId: shop.place.branchId("chennai"),
        date: TODAY,
        reason: "Wrong account",
        accountId: shop.known.bank,
        lines: [{ itemId: shop.known.saree, quantity: 1000, unitCost: 100 }],
      },
    })
    expect(reply.error).toMatchObject({ code: "INVALID", field: "accountId" })
  })
})

it("stays right through a long mix of actions", async () => {
  // A fixed sequence, so that a failure can be repeated.
  let seed = 7
  const random = (below: number) => (seed = (seed * 16_807) % 2_147_483_647) % below
  const items = [await newItem("MIX1"), await newItem("MIX2", { gstRate: 1800 })]
  const invoices: string[] = []
  const payments: string[] = []
  for (let step = 0; step < 45; step++) {
    const item = items[random(2)]
    const action = random(6)
    if (action <= 1) await shop.buy(item, 1 + random(9), 1 + random(99_999))
    else if (action === 2) {
      const values = shop.values(shop.known.customer, [
        lineOf(item, 1 + random(5), 1 + random(199_999), { discount: random(3000) }),
      ])
      const id = await shop.owner.browser.do<string>(SAVE, {
        at: shop.at,
        kind: "invoice",
        values,
      })
      if (!(await send(SUBMIT, { id })).error) invoices.push(id)
    } else if (invoices.length === 0) continue
    else {
      const invoice = await shop.document(invoices[random(invoices.length)])
      const open = invoice.total - invoice.settled
      if (action === 3 && open > 0) {
        const amount = 1 + random(open)
        const reply = await send(PAY, {
          kind: "received",
          values: shop.payment(shop.known.customer, amount + random(500), [
            { documentId: invoice.id, amount },
          ]),
        })
        if (reply.data) payments.push((reply.data.recordPayment as { id: string }).id)
      } else if (action === 4) {
        const [line] = invoice.lines
        if (line.left > 0)
          await send(NOTE, {
            sourceId: invoice.id,
            values: {
              date: TODAY,
              reason: "Mixed",
              returnsStock: random(2) === 0,
              lines: [{ lineId: line.id, quantity: 1 + random(line.left) }],
            },
          })
      } else if (payments.length > 0 && random(2) === 0)
        await send(CANCEL_PAYMENT, { id: payments[random(payments.length)] })
      else await send(CANCEL, { id: invoice.id })
    }
    if (step % 5 === 4) await shop.checkBooks()
  }
  await shop.checkBooks()
}, 60_000)

it("refuses contacts and GSTINs that are wrong", async () => {
  const save = (values: object) => send(SAVE_CONTACT, { values })
  expect(
    (await save(contactValues("Typo", { gstin: "33AAAAA0000A1ZZ" }))).error?.field
  ).toBe("gstin")
  expect(
    (await save(contactValues("State", { gstin: gstin("29DDDDD0000D1Z") }))).error?.field
  ).toBe("gstin")
  expect(
    (await save(contactValues("Double", { gstin: gstin("33BBBBB1111B1Z") }))).error
  ).toMatchObject({
    code: "CONFLICT",
    message: "Lakshmi Stores already has this GSTIN.",
  })
})
