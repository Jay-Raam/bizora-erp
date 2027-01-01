import { beforeAll, describe, expect, it } from "vitest"
import { extractText, getDocumentProxy } from "unpdf"
import { handlePaper } from "@/server/http/papers-handler"
import { addDays, formatDate } from "@/shared/dates"
import { APP, createOrganisation, join, superuser, TODAY, type Person } from "./browser"
import {
  ADJUST,
  CANCEL,
  CANCEL_TRANSFER,
  CONVERT,
  itemValues,
  lineOf,
  NOTE,
  openShop,
  RECEIVE,
  SAVE,
  SAVE_ITEM,
  SEND,
  SUBMIT,
  type Shop,
} from "./trade"

const BATCHES = `query($at: PlaceInput!, $itemId: ID, $view: BatchView) { batches(at: $at, itemId: $itemId, view: $view, first: 100) { total rows { id number expiresOn item stock } } }`
const CHANGE = `mutation($at: PlaceInput!, $id: ID!, $number: String!, $expiresOn: Day) { changeBatch(at: $at, id: $id, number: $number, expiresOn: $expiresOn) }`
const LINES = `query($at: PlaceInput!, $id: ID!) { document(at: $at, id: $id) { lines { id batch moved } } }`
const EDIT = `mutation($at: PlaceInput!, $id: ID!, $values: DocumentInput!) { editDocument(at: $at, id: $id, values: $values) }`
const MOVES = `query($at: PlaceInput!, $itemId: ID!) { stockMovements(at: $at, itemId: $itemId) { rows { label batches } } }`
type Row = { id: string; number: string; expiresOn: string | null; stock: number }

const SOON = addDays(TODAY, 10)
const LATER = addDays(TODAY, 200)
const PAST = addDays(TODAY, -1)

let shop: Shop
let count = 0
beforeAll(async () => {
  shop = await openShop()
})

const send = (query: string, more: object, person: Person = shop.owner) =>
  person.browser.send(query, { at: shop.at, ...more })
const medicine = async (more: object = {}) =>
  (
    await send(SAVE_ITEM, {
      values: itemValues(`MED${++count}`, { tracksBatches: true, ...more }),
    })
  ).data!.saveItem as string
const buy = (itemId: string, quantity: number, batch: string, expiresOn: string | null) =>
  shop.issue(
    "bill",
    shop.values(shop.known.vendor, [
      lineOf(itemId, quantity, 10_000, { batch, expiresOn }),
    ])
  )
/** The answer to issuing, which may be a refusal. */
async function tryIssue(kind: string, contactId: string, lines: object[], more = {}) {
  const id = await shop.owner.browser.do<string>(SAVE, {
    at: shop.at,
    kind,
    values: shop.values(contactId, lines, more),
  })
  return { id, answer: await send(SUBMIT, { id }) }
}
const sell = (itemId: string, quantity: number, more: object = {}) =>
  tryIssue("invoice", shop.known.customer, [lineOf(itemId, quantity, 20_000, more)])
/** What is there by batch: "B1 5". */
async function shelf(itemId: string, branch: string | null = null) {
  const { rows } = await shop.owner.browser.do<{ rows: Row[] }>(BATCHES, {
    at: { ...shop.at, branch },
    itemId,
  })
  return rows.map((row) => `${row.number} ${row.stock / 1000}`)
}
const movedOf = async (id: string) =>
  (
    await shop.owner.browser.do<{
      lines: { id: string; batch: string; moved: string }[]
    }>(LINES, {
      at: shop.at,
      id,
    })
  ).lines

describe("goods with batches", () => {
  it("come in with a number, and leave by what expires first", async () => {
    const id = await medicine()
    const bare = await tryIssue("bill", shop.known.vendor, [lineOf(id, 1, 10_000)])
    expect(bare.answer.error?.code).toBe("INVALID")
    expect(bare.answer.error?.message).toContain("Enter the batch number")
    await buy(id, 5, "LATE", LATER)
    await buy(id, 3, "SOON", SOON)
    await buy(id, 4, "NEVER", null)
    expect(await shelf(id)).toEqual(["SOON 3", "LATE 5", "NEVER 4"])
    const { id: invoice, answer } = await sell(id, 6)
    expect(answer.error).toBeUndefined()
    expect(await shelf(id)).toEqual(["LATE 2", "NEVER 4"])
    const [line] = await movedOf(invoice)
    expect(line.moved).toMatch(/^SOON, expires .+; LATE, expires /)
    const { rows } = (await send(MOVES, { itemId: id })).data!.stockMovements as {
      rows: { batches: string }[]
    }
    expect(rows[0].batches).toBe(line.moved)
  })

  it("leave from the batch that was chosen, if there is enough", async () => {
    const id = await medicine()
    await buy(id, 3, "A", SOON)
    await buy(id, 5, "B", LATER)
    expect((await sell(id, 2, { batch: "b" })).answer.error).toBeUndefined()
    expect(await shelf(id)).toEqual(["A 3", "B 3"])
    const much = await sell(id, 4, { batch: "B" })
    expect(much.answer.error?.code).toBe("CONFLICT")
    expect(much.answer.error?.message).toContain("Not enough of batch B")
    expect((await sell(id, 1, { batch: "NOPE" })).answer.error?.code).toBe("INVALID")
    expect(await shelf(id)).toEqual(["A 3", "B 3"])
  })

  it("are never sold after they expired, but can be thrown away", async () => {
    const id = await medicine()
    await buy(id, 4, "OLD", PAST)
    await buy(id, 2, "NEW", LATER)
    const auto = await sell(id, 3)
    expect(auto.answer.error?.code).toBe("CONFLICT")
    expect(auto.answer.error?.message).toContain("has expired")
    expect((await sell(id, 1, { batch: "OLD" })).answer.error?.message).toContain(
      "expired on"
    )
    expect((await sell(id, 2)).answer.error).toBeUndefined()
    const view = async (name: string) =>
      (
        await shop.owner.browser.do<{ rows: Row[] }>(BATCHES, {
          at: shop.at,
          itemId: id,
          view: name,
        })
      ).rows.map((row) => row.number)
    expect(await view("expired")).toEqual(["OLD"])
    expect(await view("soon")).toEqual([])
    const away = await send(ADJUST, {
      values: {
        branchId: shop.place.branchId("chennai"),
        date: TODAY,
        reason: "Expired goods",
        accountId: shop.known.differences,
        lines: [{ itemId: id, quantity: -4_000, unitCost: 0 }],
      },
    })
    expect(away.error).toBeUndefined()
    expect(await shelf(id)).toEqual([])
  })

  it("use up first what was there before the item had batches", async () => {
    const id = await medicine({ tracksBatches: false })
    await shop.buy(id, 5, 10_000)
    const item = (code: string, more: object) =>
      send(SAVE_ITEM, { id, values: itemValues(code, more) })
    const code = `MED${count}`
    expect((await item(code, { tracksBatches: true })).error).toBeUndefined()
    await buy(id, 5, "FIRST", SOON)
    expect((await sell(id, 6)).answer.error).toBeUndefined()
    expect(await shelf(id)).toEqual(["FIRST 4"])
    // Left out, it stays on. With goods in batches it cannot be switched off.
    expect((await item(code, {})).error).toBeUndefined()
    expect((await item(code, { tracksBatches: false })).error?.code).toBe("CONFLICT")
    await sell(id, 4)
    expect((await item(code, { tracksBatches: false })).error).toBeUndefined()
  })
})

describe("goods that go back", () => {
  it("return to their batches with a credit note, one after the other", async () => {
    const id = await medicine()
    await buy(id, 3, "A", SOON)
    await buy(id, 5, "B", LATER)
    const { id: invoice } = await sell(id, 6)
    expect(await shelf(id)).toEqual(["B 2"])
    const [line] = await movedOf(invoice)
    const back = (quantity: number, returnsStock = true) =>
      send(NOTE, {
        sourceId: invoice,
        values: {
          date: TODAY,
          reason: "Sent back",
          returnsStock,
          lines: [{ lineId: line.id, quantity: quantity * 1000 }],
        },
      })
    const first = await back(4)
    expect(first.error).toBeUndefined()
    expect(await shelf(id)).toEqual(["A 3", "B 3"])
    expect((await back(1, false)).error).toBeUndefined()
    expect(await shelf(id)).toEqual(["A 3", "B 3"])
    expect((await back(1)).error).toBeUndefined()
    expect(await shelf(id)).toEqual(["A 3", "B 4"])
    // A cancelled note takes exactly its own goods away again.
    const note = (first.data!.createNote as { id: string }).id
    expect((await send(CANCEL, { id: note })).error).toBeUndefined()
    expect(await shelf(id)).toEqual(["B 3"])
  })

  it("go back to the vendor from their own batch", async () => {
    const id = await medicine()
    const bill = await buy(id, 5, "A", SOON)
    await buy(id, 5, "B", LATER)
    await sell(id, 4, { batch: "A" })
    const [line] = await movedOf(bill.id)
    const back = (quantity: number) =>
      send(NOTE, {
        sourceId: bill.id,
        values: {
          date: TODAY,
          reason: "Broken",
          returnsStock: true,
          lines: [{ lineId: line.id, quantity: quantity * 1000 }],
        },
      })
    expect((await back(2)).error?.message).toContain("Not enough of batch A")
    expect((await back(1)).error).toBeUndefined()
    expect(await shelf(id)).toEqual(["B 5"])
  })

  it("are as before when an invoice is cancelled, and a used bill stays", async () => {
    const id = await medicine()
    const bill = await buy(id, 3, "A", SOON)
    await buy(id, 5, "B", LATER)
    const { id: invoice } = await sell(id, 5)
    expect((await send(CANCEL, { id: bill.id })).error?.code).toBe("CONFLICT")
    expect((await send(CANCEL, { id: invoice })).error).toBeUndefined()
    expect(await shelf(id)).toEqual(["A 3", "B 5"])
    expect((await send(CANCEL, { id: bill.id })).error).toBeUndefined()
    expect(await shelf(id)).toEqual(["B 5"])
  })

  it("move to another batch when the bill is corrected", async () => {
    const id = await medicine()
    const values = shop.values(shop.known.vendor, [
      lineOf(id, 5, 10_000, { batch: "WRONG", expiresOn: SOON }),
    ])
    const bill = await shop.issue("bill", values)
    const edited = await send(EDIT, {
      id: bill.id,
      values: {
        ...values,
        lines: [lineOf(id, 5, 10_000, { batch: "RIGHT", expiresOn: LATER })],
      },
    })
    expect(edited.error).toBeUndefined()
    expect(await shelf(id)).toEqual(["RIGHT 5"])
  })
})

describe("goods that move before their bill or invoice", () => {
  it("keep the batches of the challan on the invoice, and of the receipt on the bill", async () => {
    const id = await medicine()
    const receipt = await tryIssue("goodsReceipt", shop.known.vendor, [
      lineOf(id, 5, 10_000, { batch: "R", expiresOn: SOON }),
    ])
    expect(receipt.answer.error).toBeUndefined()
    expect(await shelf(id)).toEqual(["R 5"])
    const bill = (await send(CONVERT, { id: receipt.id })).data!.convertDocument as string
    const document = await shop.document(bill)
    await send(SAVE, {
      id: bill,
      kind: "bill",
      values: shop.values(shop.known.vendor, [lineOf(id, 5, 10_000)], {
        reference: `R-${document.id ?? count}`,
      }),
    })
    expect((await send(SUBMIT, { id: bill })).error).toBeUndefined()
    expect(await shelf(id)).toEqual(["R 5"])
    expect((await movedOf(bill))[0].moved).toMatch(/^R, expires/)

    const challan = await tryIssue("deliveryChallan", shop.known.customer, [
      lineOf(id, 2, 20_000),
    ])
    expect(challan.answer.error).toBeUndefined()
    expect(await shelf(id)).toEqual(["R 3"])
    const invoice = (await send(CONVERT, { id: challan.id })).data!
      .convertDocument as string
    expect((await send(SUBMIT, { id: invoice })).error).toBeUndefined()
    expect(await shelf(id)).toEqual(["R 3"])
    const [line] = await movedOf(invoice)
    expect(line.moved).toMatch(/^R, expires/)
    const back = await send(NOTE, {
      sourceId: invoice,
      values: {
        date: TODAY,
        reason: "Sent back",
        returnsStock: true,
        lines: [{ lineId: line.id, quantity: 1_000 }],
      },
    })
    expect(back.error).toBeUndefined()
    expect(await shelf(id)).toEqual(["R 4"])
  })

  it("arrive in the other branch as the batches that were sent", async () => {
    const id = await medicine()
    await buy(id, 3, "A", PAST)
    await buy(id, 5, "B", LATER)
    const move = async (lines: object[]) =>
      await send(SEND, {
        values: {
          fromBranchId: shop.place.branchId("chennai"),
          toBranchId: shop.place.branchId("madurai"),
          date: TODAY,
          notes: "",
          lines,
        },
      })
    const sent = await move([{ itemId: id, quantity: 4_000 }])
    expect(sent.error).toBeUndefined()
    expect(await shelf(id, "chennai")).toEqual(["B 4"])
    const transfer = sent.data!.sendTransfer as string
    expect((await send(RECEIVE, { id: transfer, date: TODAY })).error).toBeUndefined()
    expect(await shelf(id, "madurai")).toEqual(["A 3", "B 1"])
    expect(await shelf(id)).toEqual(["A 3", "B 5"])
    const back = await move([{ itemId: id, quantity: 2_000, batch: "B" }])
    expect(await shelf(id, "chennai")).toEqual(["B 2"])
    await send(CANCEL_TRANSFER, { id: back.data!.sendTransfer, date: TODAY })
    expect(await shelf(id, "chennai")).toEqual(["B 4"])
  })
})

describe("one batch", () => {
  const correct = (itemId: string, lines: object[]) =>
    send(ADJUST, {
      values: {
        branchId: shop.place.branchId("chennai"),
        date: TODAY,
        reason: "Yearly count",
        accountId: shop.known.differences,
        lines: lines.map((line) => ({ itemId, unitCost: 10_000, ...line })),
      },
    })
  it("has one expiry date, which can be corrected", async () => {
    const id = await medicine()
    expect(
      (
        await correct(id, [
          { quantity: 2_000, batch: "X", expiresOn: SOON },
          { quantity: 3_000, batch: "Y" },
        ])
      ).error
    ).toBeUndefined()
    const twice = await correct(id, [
      { quantity: 1_000, batch: "x" },
      { quantity: 1_000, batch: "X" },
    ])
    expect(twice.error?.code).toBe("INVALID")
    const other = await correct(id, [{ quantity: 1_000, batch: "x", expiresOn: LATER }])
    expect(other.error?.message).toContain("is known already")
    // Without a date it joins the known batch.
    expect((await correct(id, [{ quantity: 1_000, batch: "x" }])).error).toBeUndefined()
    expect(await shelf(id)).toEqual(["X 3", "Y 3"])

    const { rows } = await shop.owner.browser.do<{ rows: Row[] }>(BATCHES, {
      at: shop.at,
      itemId: id,
    })
    const change = (number: string, expiresOn: string | null, person?: Person) =>
      send(CHANGE, { id: rows[0].id, number, expiresOn }, person)
    expect((await change("y", SOON)).error?.code).toBe("CONFLICT")
    expect((await change("X-1", LATER)).error).toBeUndefined()
    expect(await shelf(id)).toEqual(["X-1 3", "Y 3"])
    const sales = await join(shop.place, "Sales", "chennai", "Selvi Sales")
    expect((await change("Z", null, sales)).error?.code).toBe("NOT_ALLOWED")
    const other2 = await createOrganisation("Batch Strangers")
    const ask = (query: string, more: object) =>
      other2.owner.browser.send(query, { at: other2.at, ...more })
    expect((await ask(CHANGE, { id: rows[0].id, number: "Z" })).error?.code).toBe(
      "NOT_FOUND"
    )
    expect((await ask(BATCHES, {})).data!.batches).toEqual({ total: 0, rows: [] })
  })

  it("is counted only in the branches that a person sees", async () => {
    const id = await medicine()
    await buy(id, 3, "HERE", SOON)
    await shop.issue(
      "bill",
      shop.values(
        shop.known.vendor,
        [lineOf(id, 7, 10_000, { batch: "HERE", expiresOn: SOON })],
        { branchId: shop.place.branchId("madurai") }
      )
    )
    const clerk = await join(shop.place, "Accountant", "chennai", "Kavin Clerk")
    const seen = (await send(BATCHES, { itemId: id }, clerk)).data!.batches as {
      rows: Row[]
    }
    expect(seen.rows.map((row) => row.stock)).toEqual([3_000])
    expect(await shelf(id)).toEqual(["HERE 10"])
  })

  it("cannot be sold twice at the same moment", async () => {
    const id = await medicine()
    await buy(id, 3, "ONE", SOON)
    const answers = await Promise.all([sell(id, 2), sell(id, 2)])
    expect(answers.filter(({ answer }) => answer.error).length).toBe(1)
    expect(await shelf(id)).toEqual(["ONE 1"])
  })

  it("is only for goods that are counted", async () => {
    const bad = await send(SAVE_ITEM, {
      values: itemValues("SERVICE", {
        kind: "service",
        hsn: "9988",
        tracksStock: false,
        tracksBatches: true,
      }),
    })
    expect(bad.error?.code).toBe("INVALID")
  })
})

it("stands on the PDF of the invoice, with its date", async () => {
  const id = await medicine()
  await buy(id, 2, "PDF-77", LATER)
  const { id: invoice } = await sell(id, 2)
  const { browser } = shop.owner
  const answer = await handlePaper(
    new Request(`${APP}/api/papers/${invoice}`, {
      method: "POST",
      headers: {
        origin: APP,
        "sec-fetch-site": "same-origin",
        "x-keel-request": "1",
        "x-real-ip": browser.ip,
        cookie: [...browser.cookies]
          .map(([name, value]) => `${name}=${value}`)
          .join("; "),
      },
      body: JSON.stringify({
        organisation: shop.place.slug,
        choices: { dueDate: true, payment: true, signature: false, color: true },
      }),
    }),
    invoice
  )
  expect(answer.status).toBe(200)
  const pdf = await getDocumentProxy(new Uint8Array(await answer.arrayBuffer()))
  const { text } = await extractText(pdf, { mergePages: true })
  expect(text.replace(/\s+/g, " ")).toContain(
    `Batch PDF-77, expires ${formatDate(LATER)}`
  )
})

it("never has more in batches than there is in stock", async () => {
  const rows: { wrong: number; checked: number }[] = []
  await superuser(async (client) => {
    const found = await client.query(`
      select count(*)::int as checked,
        count(*) filter (where b.quantity > coalesce(s.quantity, 0))::int as wrong
      from (select b.item_id, t.branch_id, sum(t.quantity) as quantity from batch_stock t
        join batches b on b.id = t.batch_id group by 1, 2) b
      left join branch_stock s on s.item_id = b.item_id and s.branch_id = b.branch_id`)
    rows.push(...found.rows)
  })
  expect(rows[0].checked).toBeGreaterThan(10)
  expect(rows[0].wrong).toBe(0)
})
