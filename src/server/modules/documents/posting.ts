import "server-only"
import { and, eq, inArray, ne } from "drizzle-orm"
import type { IsoDate } from "@/shared/dates"
import { documentNumber } from "@/shared/gst"
import { sum, type Paise } from "@/shared/money"
import { nextParts, type BatchPart } from "@/shared/trade/batch"
import { piecesOf } from "@/shared/trade/units"
import {
  DOCUMENT_KINDS,
  isNote,
  movesGoods,
  type DocumentKind,
} from "@/shared/trade/document-kinds"
import { contacts, documentLines, documents, items } from "../../db/schema"
import { AppError } from "../../errors"
import type { Branch } from "../access/access"
import type { Workspace } from "../access/workspace"
import { termsFor } from "../branding/settings.service"
import {
  checkBooksOpen,
  postEntry,
  reverseEntry,
  systemAccounts,
  takeNumber,
} from "../ledger/ledger.service"
import {
  purchaseMonth,
  refuseIfFiled,
  salesMonth,
  whileMonthOpen,
} from "../gst/tax-month"
import { findBranch } from "../organisation/organisation.service"
import { moveStock, type Moved, type StockChange } from "../stock/stock.service"
import { postingsOf, swapSides, type Posting } from "./posting.rules"
import type { Document } from "./settling"

const SERIES: Partial<Record<DocumentKind, string>> = {
  invoice: "SI",
  creditNote: "CN",
  bill: "PB",
  debitNote: "DN",
  goodsReceipt: "GR",
  deliveryChallan: "CH",
}

type Line = typeof documentLines.$inferSelect

const taxOf = (line: Line) => line.cgst + line.sgst + line.igst

const PREFIX_COLUMNS = {
  invoice: "invoicePrefix",
  purchaseOrder: "poPrefix",
  bill: "billPrefix",
} as const

const prefixOf = (branch: Branch, kind: DocumentKind) =>
  kind in PREFIX_COLUMNS
    ? branch[PREFIX_COLUMNS[kind as keyof typeof PREFIX_COLUMNS]]
    : ""

/** Gives the document its number, and makes it count in the stock and in the books. */
export async function issueDocument(
  workspace: Workspace,
  document: Document
): Promise<Document> {
  const { tx } = workspace
  const kind = document.kind as DocumentKind
  const { series, posts, label } = DOCUMENT_KINDS[kind]
  const branch = await findBranch(workspace, document.branchId, true)
  const [contact] = await tx
    .select()
    .from(contacts)
    .where(eq(contacts.id, document.contactId))
  // Nothing is owed for these, but their goods count in the stock and the books.
  const onlyGoods = movesGoods(kind)
  if (posts || onlyGoods) checkBooksOpen(workspace, document.date)
  const isSale = DOCUMENT_KINDS[kind].side === "sales"
  const taxPeriod = posts
    ? await (isSale ? salesMonth : purchaseMonth)(workspace, branch.gstin, document.date)
    : null

  const count = await takeNumber(workspace, branch.id, `document ${kind}`, document.date)
  // A prefix of its own stands instead of the branch code and the letter.
  const own = prefixOf(branch, kind)
  const number = documentNumber(
    own || branch.code,
    document.date,
    own ? "" : series,
    count
  )
  const facts = {
    number,
    memo: `${label} ${number}, ${contact.name}`,
    claimsTax: branch.gstin !== null,
  }
  const entry = posts
    ? await post(workspace, document, facts)
    : onlyGoods
      ? await (kind === "goodsReceipt" ? postReceipt : postDelivery)(
          workspace,
          document,
          facts
        )
      : null

  // Buying from somebody without a GSTIN under reverse charge, the buyer writes the invoice.
  const writesOwn =
    kind === "bill" && document.reverseCharge && branch.gstin !== null && !contact.gstin
  const selfNumber = writesOwn
    ? documentNumber(
        branch.code,
        document.date,
        "F",
        await takeNumber(workspace, branch.id, "self invoice", document.date)
      )
    : null
  const terms = await termsFor(workspace, kind)
  const [issued] = await whileMonthOpen(() =>
    tx
      .update(documents)
      .set({
        status: "open",
        number,
        selfNumber,
        entryId: entry?.id,
        taxPeriod,
        terms,
        ...(kind === "bill" && { settled: document.tds }),
        // Invoices carry the name of the business. The branch gives the address and the GSTIN.
        ...copyParties(
          kind,
          { ...branch, name: workspace.access.organisation.name },
          contact
        ),
      })
      .where(eq(documents.id, document.id))
      .returning()
  )
  return issued
}

type Party = {
  name: string
  gstin: string | null
  address: string
  stateCode: string
}

function copyParties(kind: DocumentKind, branch: Party, contact: Party) {
  const copy = ({ name, gstin, address, stateCode }: Party) => ({
    name,
    gstin,
    address,
    stateCode,
  })
  const [seller, buyer] =
    DOCUMENT_KINDS[kind].side === "sales" ? [branch, contact] : [contact, branch]
  return { seller: copy(seller), buyer: copy(buyer) }
}

type Facts = { number: string; memo: string; claimsTax: boolean }

/** What a bill or an invoice was made from, when that moved its goods already. */
const MOVED_BY: Record<string, string> = {
  bill: "goodsReceipt",
  invoice: "deliveryChallan",
}

/** The lines of the goods receipt or the delivery challan, if there was one. */
export async function movedBefore(workspace: Workspace, document: Document) {
  const by = MOVED_BY[document.kind]
  if (!by || !document.sourceId) return null
  const [source] = await workspace.tx
    .select({ kind: documents.kind })
    .from(documents)
    .where(eq(documents.id, document.sourceId))
  return source?.kind === by ? loadLines(workspace, document.sourceId) : null
}

/** The batch written on a line. Empty for goods that leave by what expires first. */
const typedBatch = ({ batch, expiresOn }: Line) => ({ number: batch, expiresOn })

/** Writes down what the goods of each line cost, and which batches they were. */
async function noteMoved({ tx }: Workspace, lines: Line[], moved: Moved[]) {
  for (const [index, { id }] of lines.entries())
    await tx.update(documentLines).set(moved[index]).where(eq(documentLines.id, id))
}

/** Goods come into stock at what they were ordered for. The bill settles the difference. */
async function postReceipt(
  workspace: Workspace,
  document: Document,
  { number, memo, claimsTax }: Facts
) {
  const lines = await loadLines(workspace, document.id)
  const values = lines.map((line) => line.taxable + (claimsTax ? 0 : taxOf(line)))
  const moved = await moveStock(
    workspace,
    {
      branchId: document.branchId,
      date: document.date,
      source: { type: "goodsReceipt", id: document.id },
      label: number,
    },
    lines.map((line, index) => ({
      itemId: line.itemId!,
      quantity: piecesOf(line),
      type: "in" as const,
      cost: values[index],
      batch: typedBatch(line),
    }))
  )
  await noteMoved(workspace, lines, moved)
  const total = sum(values)
  return postEntry(workspace, {
    branchId: document.branchId,
    date: document.date,
    memo,
    series: SERIES.goodsReceipt!,
    source: { type: "goodsReceipt", id: document.id },
    lines: await toEntryLines(workspace, [
      { account: "inventory", debit: total, credit: 0 },
      { account: "goods_received", debit: 0, credit: total },
    ]),
  })
}

/** Goods leave at what they cost. The invoice turns that into the cost of a sale. */
async function postDelivery(
  workspace: Workspace,
  document: Document,
  { number, memo }: Facts
) {
  const lines = await loadLines(workspace, document.id)
  const source = { type: "deliveryChallan", id: document.id }
  const moved = await moveStock(
    workspace,
    {
      branchId: document.branchId,
      date: document.date,
      source,
      label: number,
      onlyFresh: true,
    },
    lines.map((line) => ({
      itemId: line.itemId!,
      quantity: piecesOf(line),
      type: "out" as const,
      cost: 0,
      batch: typedBatch(line),
    }))
  )
  await noteMoved(workspace, lines, moved)
  const total = sum(moved.map(({ cost }) => cost))
  // Goods that came for nothing leave for nothing, and the books have no empty entries.
  if (total === 0) return null
  return postEntry(workspace, {
    branchId: document.branchId,
    date: document.date,
    memo,
    series: SERIES.deliveryChallan!,
    source,
    lines: await toEntryLines(workspace, [
      { account: "goods_delivered", debit: total, credit: 0 },
      { account: "inventory", debit: 0, credit: total },
    ]),
  })
}

/**
 * What the goods of an invoice cost when they left with its challan. The quantities of each item
 * are the same, but the lines can be split in another way.
 */
function shareCosts(lines: Line[], delivered: Line[]): Map<string, Paise> {
  const costs = new Map<string, Paise>()
  for (const itemId of new Set(lines.map((line) => line.itemId))) {
    const own = lines.filter((line) => line.itemId === itemId)
    let quantity = sum(own.map(piecesOf))
    let cost = sum(delivered.filter((line) => line.itemId === itemId).map((l) => l.cost))
    for (const line of own) {
      const share = quantity === 0 ? 0 : Math.round((cost * piecesOf(line)) / quantity)
      costs.set(line.id, share)
      quantity -= piecesOf(line)
      cost -= share
    }
  }
  return costs
}

/** The batches that left with the challan or came with the receipt, shared out to these lines. */
function shareBatches(lines: Line[], moved: Line[]): Map<string, BatchPart[]> {
  const shared = new Map<string, BatchPart[]>()
  const gone = new Map<string, BatchPart[]>()
  for (const line of lines) {
    const all = moved
      .filter((one) => one.itemId === line.itemId)
      .flatMap((one) => one.batches)
    const before = gone.get(line.itemId!) ?? []
    const parts = nextParts(all, before, piecesOf(line))
    shared.set(line.id, parts)
    gone.set(line.itemId!, [...before, ...parts])
  }
  return shared
}

/**
 * The batches that a note takes back: those of its line on the invoice or bill, after what
 * earlier notes took back of them.
 */
async function batchesTakenBack(
  { tx }: Workspace,
  note: Document,
  lines: Line[]
): Promise<Map<string, BatchPart[]>> {
  const ids = lines.flatMap((line) => line.sourceLineId ?? [])
  if (ids.length === 0) return new Map()
  const sources = await tx
    .select({ id: documentLines.id, batches: documentLines.batches })
    .from(documentLines)
    .where(inArray(documentLines.id, ids))
  const earlier = await tx
    .select({ sourceId: documentLines.sourceLineId, batches: documentLines.batches })
    .from(documentLines)
    .innerJoin(documents, eq(documents.id, documentLines.documentId))
    .where(
      and(
        inArray(documentLines.sourceLineId, ids),
        eq(documents.returnsStock, true),
        inArray(documents.status, ["open", "closed"]),
        ne(documents.id, note.id)
      )
    )
  return new Map(
    lines.map((line) => [
      line.id,
      nextParts(
        sources.find((source) => source.id === line.sourceLineId)?.batches ?? [],
        earlier
          .filter((one) => one.sourceId === line.sourceLineId)
          .flatMap((one) => one.batches),
        piecesOf(line)
      ),
    ])
  )
}

async function post(
  workspace: Workspace,
  document: Document,
  { number, memo, claimsTax }: Facts
) {
  if (document.total === 0) throw new AppError("INVALID", "The total must be above zero.")
  const { tx } = workspace
  const kind = document.kind as DocumentKind
  const { side } = DOCUMENT_KINDS[kind]
  const lines = await loadLines(workspace, document.id)
  const received = await movedBefore(workspace, document)
  const counted = await stockLines(workspace, lines)
  const delivered = side === "sales" && received ? shareCosts(counted, received) : null
  const moving = received || (isNote(kind) && !document.returnsStock) ? [] : counted
  const billed = new Set(received ? counted.map((line) => line.id) : [])

  // What bought goods cost: with the tax, when it cannot be claimed back.
  const costOf = (line: Line) =>
    side === "sales"
      ? (delivered?.get(line.id) ?? line.cost)
      : line.taxable + (claimsTax ? 0 : taxOf(line))
  const type = { invoice: "out", creditNote: "in", bill: "in", debitNote: "back" }[
    kind as "invoice" | "creditNote" | "bill" | "debitNote"
  ] as StockChange["type"]
  const back = isNote(kind) ? await batchesTakenBack(workspace, document, moving) : null
  const moved = await moveStock(
    workspace,
    {
      branchId: document.branchId,
      date: document.date,
      source: { type: kind, id: document.id },
      label: number,
      onlyFresh: kind === "invoice",
    },
    moving.map((line) => ({
      itemId: line.itemId!,
      quantity: piecesOf(line),
      type,
      cost: costOf(line),
      ...(back ? { parts: back.get(line.id) ?? [] } : { batch: typedBatch(line) }),
    }))
  )
  const costs = moved.map(({ cost }) => cost)
  const costByLine = new Map(moving.map((line, index) => [line.id, costs[index]]))
  for (const line of lines) if (billed.has(line.id)) costByLine.set(line.id, costOf(line))
  const batchesByLine = received
    ? shareBatches(counted, received)
    : new Map(moving.map((line, index) => [line.id, moved[index].batches]))
  for (const [id, cost] of costByLine) {
    await tx
      .update(documentLines)
      .set({ cost, batches: batchesByLine.get(id) ?? [] })
      .where(eq(documentLines.id, id))
  }

  const postings = postingsOf({
    side,
    reverseCharge: document.reverseCharge,
    claimsTax,
    total: document.total,
    lines: lines.map((line) => ({
      ...line,
      cost: costByLine.get(line.id) ?? 0,
      movesStock: costByLine.has(line.id),
      received: billed.has(line.id),
    })),
  })
  // Returned goods may leave at another cost than they came in with, after later purchases.
  const difference = type === "back" ? sum(moving.map(costOf)) - sum(costs) : 0
  return postEntry(workspace, {
    branchId: document.branchId,
    date: document.date,
    memo,
    series: SERIES[kind]!,
    source: { type: kind, id: document.id },
    revision: document.revision,
    lines: await toEntryLines(workspace, [
      ...(isNote(kind) ? swapSides(postings) : postings),
      ...(kind === "bill" ? heldBack(document.tds) : []),
      ...differencePostings(difference),
      // Only what was bought can have become dearer since the goods came.
      ...(side === "purchases"
        ? priceChange(
            sum(counted.filter((line) => billed.has(line.id)).map(costOf)) -
              sum((received ?? []).map((line) => line.cost))
          )
        : []),
    ]),
  })
}

/** The vendor gets this much less, and the government gets it. */
const heldBack = (tds: Paise): Posting[] =>
  tds === 0
    ? []
    : [
        { account: "payables", debit: tds, credit: 0 },
        { account: "tds_vendors", debit: 0, credit: tds },
      ]

/** The bill asks `more` than the goods were received at. The receipt is cleared exactly. */
function priceChange(more: Paise): Posting[] {
  if (more === 0) return []
  const [debit, credit] = [Math.max(more, 0), Math.max(-more, 0)]
  return [
    { account: "stock_differences", debit, credit },
    { account: "goods_received", debit: credit, credit: debit },
  ]
}

/** The books took `difference` more out of Inventory than the shelves did. */
function differencePostings(difference: Paise): Posting[] {
  if (difference === 0) return []
  const [debit, credit] = [Math.max(difference, 0), Math.max(-difference, 0)]
  return [
    { account: "inventory", debit, credit },
    { account: "stock_differences", debit: credit, credit: debit },
  ]
}

async function toEntryLines(workspace: Workspace, postings: Posting[]) {
  const known = await systemAccounts(workspace)
  return postings.map(({ account, debit, credit }) => ({
    accountId: typeof account === "string" ? known.get(account)! : account.id,
    debit,
    credit,
    note: "",
  }))
}

/** Puts back the stock and the books of a document that is cancelled. */
export async function unpostDocument(
  workspace: Workspace,
  document: Document,
  today: IsoDate
) {
  const kind = document.kind as DocumentKind
  if (!document.entryId && !movesGoods(kind)) return
  const isSale = DOCUMENT_KINDS[kind].side === "sales"
  await refuseIfFiled(
    workspace,
    (isSale ? document.seller : document.buyer)?.gstin ?? null,
    isSale ? "GSTR-1" : "GSTR-3B",
    document.taxPeriod,
    isNote(kind)
      ? "It can no longer be cancelled."
      : `Write a ${isSale ? "credit" : "debit"} note instead.`
  )
  const date = today < document.date ? document.date : today
  checkBooksOpen(workspace, date)
  const lines = await loadLines(workspace, document.id)
  // When the goods moved with another paper before, this one moved none.
  const moved =
    (isNote(kind) && !document.returnsStock) || (await movedBefore(workspace, document))
      ? []
      : await stockLines(workspace, lines)
  const cameIn = kind === "bill" || kind === "creditNote" || kind === "goodsReceipt"
  const source = { type: kind, id: document.id }
  const costs = await moveStock(
    workspace,
    {
      branchId: document.branchId,
      date,
      source,
      label: `${document.number}, cancelled`,
    },
    moved.map(({ itemId, cost, batches, ...line }) => ({
      itemId: itemId!,
      quantity: piecesOf(line),
      type: cameIn ? "back" : "in",
      cost,
      parts: batches,
    }))
  )
  const memo = `Cancelled: ${DOCUMENT_KINDS[kind].label} ${document.number}`
  if (document.entryId)
    await reverseEntry(workspace, document.entryId, { date, memo, source })
  const difference =
    sum(moved.map((line) => line.cost)) - sum(costs.map(({ cost }) => cost))
  if (difference === 0) return
  await postEntry(workspace, {
    branchId: document.branchId,
    date,
    memo: `${memo}, stock difference`,
    series: SERIES[kind]!,
    source: { type: `${kind}.difference`, id: document.id },
    lines: await toEntryLines(workspace, differencePostings(difference)),
  })
}

/**
 * Takes the old figures of an edited bill out of the books and the stock, and puts the new
 * ones in. `write` saves the new version in between.
 */
export async function repostBill(
  workspace: Workspace,
  before: Document,
  oldLines: Line[],
  write: () => Promise<Document>
): Promise<void> {
  const source = { type: "bill", id: before.id }
  const memo = `Changed: Bill ${before.number}`
  await reverseEntry(workspace, before.entryId!, { date: before.date, memo, source })
  const after = await write()
  const entry = await post(workspace, after, {
    number: after.number!,
    memo: `Bill ${after.number}, ${after.seller!.name}`,
    claimsTax: (after.buyer?.gstin ?? null) !== null,
  })
  await workspace.tx
    .update(documents)
    .set({ entryId: entry.id })
    .where(eq(documents.id, after.id))

  // The new goods are in already, so taking the old ones out cannot run short for a moment.
  if (await movedBefore(workspace, before)) return
  const moved = await stockLines(workspace, oldLines)
  const costs = await moveStock(
    workspace,
    {
      branchId: before.branchId,
      date: before.date,
      source: { type: "bill", id: before.id },
      label: `${before.number}, changed`,
    },
    moved.map(({ itemId, cost, batches, ...line }) => ({
      itemId: itemId!,
      quantity: piecesOf(line),
      type: "back",
      cost,
      parts: batches,
    }))
  )
  const difference =
    sum(moved.map((line) => line.cost)) - sum(costs.map(({ cost }) => cost))
  if (difference === 0) return
  await postEntry(workspace, {
    branchId: before.branchId,
    date: before.date,
    memo: `${memo}, stock difference`,
    series: SERIES.bill!,
    source: { type: "bill.changed.difference", id: before.id },
    revision: after.revision,
    lines: await toEntryLines(workspace, differencePostings(difference)),
  })
}

export async function loadLines({ tx, access }: Workspace, documentId: string) {
  return tx
    .select()
    .from(documentLines)
    .where(
      and(
        eq(documentLines.orgId, access.organisation.id),
        eq(documentLines.documentId, documentId)
      )
    )
    .orderBy(documentLines.lineNumber)
}

/** The lines whose item is counted in stock. */
export async function stockLines({ tx }: Workspace, lines: Line[]): Promise<Line[]> {
  const ids = lines.flatMap((line) => line.itemId ?? [])
  if (ids.length === 0) return []
  const counted = await tx
    .select({ id: items.id })
    .from(items)
    .where(and(inArray(items.id, ids), eq(items.tracksStock, true)))
  const known = new Set(counted.map((item) => item.id))
  return lines.filter((line) => line.itemId && known.has(line.itemId))
}
