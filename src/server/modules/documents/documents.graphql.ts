import "server-only"
import { z } from "zod"
import { todayInIndia } from "@/shared/dates"
import { rightFor, type Permission } from "@/shared/permissions"
import { batchesText } from "@/shared/trade/batch"
import { piecesText } from "@/shared/trade/units"
import { ALL_DOCUMENT_KINDS, isNote } from "@/shared/trade/document-kinds"
import { documentSchema, noteSchema } from "@/shared/trade/document.schema"
import { DOCUMENT_STATUSES, type PartyCopy } from "../../db/schema"
import { AppError } from "../../errors"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import { TdsKindEnum } from "../tds/tds-kind"
import * as lists from "./document-list.service"
import * as service from "./documents.service"
import { editDocument } from "./revising"

const id = z.uuid()

const KindEnum = builder.enumType("DocumentKind", { values: ALL_DOCUMENT_KINDS })
const StatusEnum = builder.enumType("DocumentStatus", { values: DOCUMENT_STATUSES })
const ViewEnum = builder.enumType("DocumentView", { values: lists.DOCUMENT_VIEWS })

type Page = Awaited<ReturnType<typeof lists.listDocuments>>

const DocumentRow = builder.objectRef<Page["rows"][number]>("DocumentRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    kind: t.expose("kind", { type: KindEnum }),
    number: t.exposeString("number", { nullable: true }),
    reference: t.exposeString("reference"),
    date: t.expose("date", { type: "Day" }),
    dueDate: t.expose("dueDate", { type: "Day" }),
    contactId: t.exposeID("contactId"),
    contact: t.exposeString("contact"),
    branch: t.exposeString("branch"),
    total: t.expose("total", { type: "Paise" }),
    settled: t.expose("settled", { type: "Paise" }),
    tds: t.expose("tds", { type: "Paise" }),
    lost: t.exposeBoolean("lost", { description: "Written off, at least in part." }),
    status: t.expose("status", { type: StatusEnum }),
  }),
})
const DocumentPage = definePage("DocumentPage", DocumentRow)
builder.objectField(DocumentPage, "open", (t) =>
  t.field({
    type: "Paise",
    description: "What is still unpaid on everything in the list, not only on this page.",
    resolve: (page) => (page as Page).open,
  })
)
const DocumentSort = defineSort("Document", [
  "date",
  "dueDate",
  "contact",
  "total",
  "number",
])

type DocumentShape = Awaited<ReturnType<typeof lists.getDocument>>

const Party = builder.objectRef<PartyCopy>("Party").implement({
  fields: (t) => ({
    name: t.exposeString("name"),
    gstin: t.exposeString("gstin", { nullable: true }),
    address: t.exposeString("address"),
    stateCode: t.exposeString("stateCode"),
  }),
})

const DocumentLine = builder
  .objectRef<DocumentShape["lines"][number]>("DocumentLine")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      itemId: t.exposeID("itemId", { nullable: true }),
      accountId: t.exposeID("accountId", { nullable: true }),
      account: t.exposeString("account", { nullable: true }),
      description: t.exposeString("description"),
      hsn: t.exposeString("hsn"),
      unit: t.exposeString("unit"),
      perUnit: t.expose("perUnit", {
        type: "Quantity",
        description: "How many of the item's own unit one of these is.",
      }),
      pieces: t.string({
        description:
          "The quantity in the item's own unit, as text. Empty when it is the same.",
        resolve: piecesText,
      }),
      batch: t.exposeString("batch", {
        description: "As typed. Empty for the first to expire.",
      }),
      expiresOn: t.expose("expiresOn", { type: "Day", nullable: true }),
      moved: t.string({
        description: "The batches that really moved, as text.",
        resolve: (line) => batchesText(line.batches),
      }),
      quantity: t.expose("quantity", { type: "Quantity" }),
      left: t.expose("left", {
        type: "Quantity",
        description:
          "What no credit or debit note has taken back yet. On an order: what is on no other document yet.",
      }),
      rate: t.expose("rate", { type: "Paise" }),
      discount: t.exposeInt("discount"),
      gstRate: t.exposeInt("gstRate"),
      taxable: t.expose("taxable", { type: "Paise" }),
      cgst: t.expose("cgst", { type: "Paise" }),
      sgst: t.expose("sgst", { type: "Paise" }),
      igst: t.expose("igst", { type: "Paise" }),
    }),
  })

const DocumentLink = builder
  .objectRef<DocumentShape["madeFrom"][number]>("DocumentLink")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      kind: t.expose("kind", { type: KindEnum }),
      number: t.exposeString("number", { nullable: true }),
      status: t.expose("status", { type: StatusEnum }),
      total: t.expose("total", { type: "Paise" }),
    }),
  })

const Settlement = builder
  .objectRef<DocumentShape["settledBy"][number]>("Settlement")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      type: t.exposeString("type", {
        description: '"payment", "tds", "badDebt", or a kind of document.',
      }),
      linkId: t.exposeID("linkId"),
      number: t.exposeString("number"),
      date: t.expose("date", { type: "Day" }),
      amount: t.expose("amount", { type: "Paise" }),
    }),
  })

const BillCost = builder.objectRef<DocumentShape["costs"][number]>("BillCost").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    date: t.expose("date", { type: "Day" }),
    amount: t.expose("amount", { type: "Paise" }),
    isHere: t.exposeBoolean("isHere", {
      description: "False when this bill gave it to the goods of another.",
    }),
    label: t.exposeString("label"),
    otherId: t.exposeID("otherId", { nullable: true }),
  }),
})

const DocumentType = builder.objectRef<DocumentShape>("Document").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    kind: t.expose("kind", { type: KindEnum }),
    number: t.exposeString("number", { nullable: true }),
    selfNumber: t.exposeString("selfNumber", { nullable: true }),
    reference: t.exposeString("reference"),
    branchId: t.exposeID("branchId"),
    branch: t.exposeString("branch"),
    contactId: t.exposeID("contactId"),
    contact: t.exposeString("contact"),
    contactEmail: t.exposeString("contactEmail"),
    contactPhone: t.exposeString("contactPhone"),
    date: t.expose("date", { type: "Day" }),
    dueDate: t.expose("dueDate", { type: "Day" }),
    placeOfSupply: t.exposeString("placeOfSupply"),
    reverseCharge: t.exposeBoolean("reverseCharge"),
    returnsStock: t.exposeBoolean("returnsStock"),
    notes: t.exposeString("notes"),
    shipToId: t.exposeID("shipToId", { nullable: true }),
    shipTo: t.exposeString("shipTo", { nullable: true }),
    taxable: t.expose("taxable", { type: "Paise" }),
    cgst: t.expose("cgst", { type: "Paise" }),
    sgst: t.expose("sgst", { type: "Paise" }),
    igst: t.expose("igst", { type: "Paise" }),
    total: t.expose("total", { type: "Paise" }),
    settled: t.expose("settled", {
      type: "Paise",
      description: "Paid, covered by notes, or held back as tax.",
    }),
    tdsKind: t.expose("tdsKind", { type: TdsKindEnum, nullable: true }),
    tdsBase: t.expose("tdsBase", { type: "Paise" }),
    tdsRate: t.exposeInt("tdsRate"),
    tds: t.expose("tds", { type: "Paise" }),
    lost: t.exposeBoolean("lost"),
    status: t.expose("status", { type: StatusEnum }),
    createdBy: t.exposeString("createdBy"),
    seller: t.expose("seller", { type: Party, nullable: true }),
    buyer: t.expose("buyer", { type: Party, nullable: true }),
    lines: t.expose("lines", { type: [DocumentLine] }),
    settledBy: t.expose("settledBy", { type: [Settlement] }),
    costs: t.expose("costs", {
      type: [BillCost],
      description: "Freight in the cost of these goods, or given to others from here.",
    }),
    hasGoods: t.exposeBoolean("hasGoods", { description: "A bill with counted goods." }),
    source: t.expose("source", { type: DocumentLink, nullable: true }),
    madeFrom: t.expose("madeFrom", {
      type: [DocumentLink],
      description: "Documents that were made from this one.",
    }),
    editable: t.string({
      nullable: true,
      description:
        "What of an issued order or bill may still change: all, rates, paper or notes.",
      resolve: (document) => document.edit?.level ?? null,
    }),
    editWhy: t.string({ resolve: (document) => document.edit?.why ?? "" }),
    changeWaiting: t.exposeBoolean("changeWaiting"),
  }),
})

const DocumentLineInput = builder.inputType("DocumentLineInput", {
  fields: (t) => ({
    itemId: t.id(),
    accountId: t.id(),
    description: t.string({ required: true }),
    hsn: t.string({ required: true }),
    quantity: t.field({ type: "Quantity", required: true }),
    unit: t.string({ description: "The bigger unit of the item. Left out for its own." }),
    rate: t.field({ type: "Paise", required: true }),
    discount: t.int({ required: true }),
    gstRate: t.int({ required: true }),
    batch: t.string({ description: "For items with batches." }),
    expiresOn: t.field({ type: "Day" }),
  }),
})
const DocumentInput = builder.inputType("DocumentInput", {
  fields: (t) => ({
    branchId: t.id({ required: true }),
    contactId: t.id({ required: true }),
    date: t.field({ type: "Day", required: true }),
    dueDate: t.field({ type: "Day", required: true }),
    placeOfSupply: t.string({ required: true }),
    reference: t.string({ required: true }),
    reverseCharge: t.boolean({ required: true }),
    notes: t.string({ required: true }),
    shipToId: t.id({ description: "Only on orders. Empty for the branch itself." }),
    tdsKind: t.field({
      type: TdsKindEnum,
      description:
        "Only on bills: what is held back as tax. Left out, as usual for the vendor. Null for none.",
    }),
    lines: t.field({ type: [DocumentLineInput], required: true }),
  }),
})
const NoteLineInput = builder.inputType("NoteLineInput", {
  fields: (t) => ({
    lineId: t.id({ required: true }),
    quantity: t.field({ type: "Quantity", required: true }),
  }),
})
const NoteInput = builder.inputType("NoteInput", {
  fields: (t) => ({
    date: t.field({ type: "Day", required: true }),
    reason: t.string({ required: true }),
    returnsStock: t.boolean({ required: true }),
    lines: t.field({ type: [NoteLineInput], required: true }),
  }),
})
const DocumentResult = builder
  .objectRef<Awaited<ReturnType<typeof service.createNote>>>("DocumentResult")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      status: t.expose("status", { type: StatusEnum }),
    }),
  })

// The service then checks the exact right for the kind and the branch.
const mayRead = allow(ALL_DOCUMENT_KINDS.map((kind): Permission => `${kind}.view`))
// The service then checks the right for exactly this kind of document and action.
const mayWrite = allow(
  ALL_DOCUMENT_KINDS.flatMap((kind) =>
    (["add", "edit", "delete"] as const).flatMap((action) => rightFor(kind, action) ?? [])
  )
)

const read = (values: typeof DocumentInput.$inferInput) =>
  check(documentSchema, {
    ...values,
    lines: values.lines.map((line) => ({
      ...line,
      itemId: line.itemId ?? null,
      accountId: line.accountId ?? null,
    })),
  })

builder.queryFields((t) => ({
  documents: t.field({
    type: DocumentPage,
    extensions: mayRead,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      kind: t.arg({ type: KindEnum, required: true }),
      view: t.arg({ type: ViewEnum }),
      contactId: t.arg.id(),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: DocumentSort }),
    },
    resolve: (_, { contactId, ...args }, context) =>
      lists.listDocuments(inside(context), {
        ...args,
        contactId: contactId ? check(id, contactId) : null,
        today: todayInIndia(),
      }),
  }),
  document: t.field({
    type: DocumentType,
    extensions: mayRead,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) => lists.getDocument(inside(context), check(id, args.id)),
  }),
}))

builder.mutationFields((t) => ({
  editDocument: t.boolean({
    description:
      "Changes an issued order or bill. True when the change now waits for approval.",
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      values: t.arg({ type: DocumentInput, required: true }),
    },
    resolve: (_, args, context) =>
      editDocument(inside(context), check(id, args.id), read(args.values)),
  }),
  saveDocument: t.id({
    description: "Leave the id out for a new draft. The server works out every amount.",
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      kind: t.arg({ type: KindEnum, required: true }),
      id: t.arg.id(),
      values: t.arg({ type: DocumentInput, required: true }),
    },
    resolve: (_, { kind, values, ...args }, context) => {
      if (isNote(kind))
        throw new AppError("INVALID", "Make a note from its invoice or bill.")
      return service.saveDocument(
        inside(context),
        kind as service.WritableKind,
        args.id ? check(id, args.id) : null,
        read(values)
      )
    },
  }),
  submitDocument: t.field({
    type: StatusEnum,
    description: "Sends it for approval, or issues it when no rule covers it.",
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) =>
      service.submitDocument(inside(context), check(id, args.id)),
  }),
  withdrawDocument: t.boolean({
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      kind: t.arg({ type: KindEnum, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, { kind, ...args }, context) => {
      await service.withdrawDocument(inside(context), kind, check(id, args.id))
      return true
    },
  }),
  discardDocument: t.boolean({
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.discardDocument(inside(context), check(id, args.id))
      return true
    },
  }),
  closeDocument: t.boolean({
    description: "For a quote or order that will not go further.",
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.closeDocument(inside(context), check(id, args.id))
      return true
    },
  }),
  cancelDocument: t.boolean({
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.cancelDocument(inside(context), check(id, args.id))
      return true
    },
  }),
  convertDocument: t.id({
    description: "Makes the draft of what comes next, such as the invoice of a quote.",
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      to: t.arg({ type: KindEnum }),
    },
    resolve: (_, args, context) =>
      service.convertDocument(inside(context), check(id, args.id), args.to),
  }),
  createNote: t.field({
    type: DocumentResult,
    description: "A credit note for an invoice, or a debit note for a bill.",
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      sourceId: t.arg.id({ required: true }),
      values: t.arg({ type: NoteInput, required: true }),
    },
    resolve: (_, { sourceId, values }, context) =>
      service.createNote(inside(context), check(id, sourceId), check(noteSchema, values)),
  }),
}))
