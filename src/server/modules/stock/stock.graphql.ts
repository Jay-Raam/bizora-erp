import "server-only"
import { z } from "zod"
import { batchesText, describeBatch } from "@/shared/trade/batch"
import {
  adjustmentSchema,
  tradeDate,
  transferSchema,
} from "@/shared/trade/document.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import { COST_SOURCES, extraCostSchema, SPREADS } from "@/shared/trade/extra-cost"
import * as adjustments from "./adjustments.service"
import * as extraCosts from "./extra-costs.service"
import * as stock from "./stock.service"
import * as transfers from "./transfers.service"

const id = z.uuid()

// ---------- Movements ----------

type MovementsShape = Awaited<ReturnType<typeof stock.listMovements>>

const StockMovement = builder
  .objectRef<MovementsShape["rows"][number]>("StockMovement")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      date: t.expose("date", { type: "Day" }),
      branch: t.exposeString("branch"),
      quantity: t.expose("quantity", { type: "Quantity" }),
      quantityAfter: t.expose("quantityAfter", { type: "Quantity" }),
      sourceType: t.exposeString("sourceType"),
      sourceId: t.exposeID("sourceId"),
      label: t.exposeString("label"),
      batches: t.string({ resolve: (row) => batchesText(row.batches) }),
    }),
  })
const StockMovements = builder.objectRef<MovementsShape>("StockMovements").implement({
  fields: (t) => ({
    rows: t.expose("rows", { type: [StockMovement] }),
    nextCursor: t.exposeString("nextCursor", { nullable: true }),
  }),
})

const BranchName = builder.objectRef<stock.BranchFacts>("BranchName").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    gstin: t.exposeString("gstin", { nullable: true }),
    open: t.exposeBoolean("open"),
  }),
})

// ---------- Corrections ----------

const AdjustmentStatus = builder.enumType("AdjustmentStatus", {
  values: ["approval", "posted", "stopped"] as const,
})

type AdjustmentRowShape = Awaited<
  ReturnType<typeof adjustments.listAdjustments>
>["rows"][number]

const AdjustmentRow = builder.objectRef<AdjustmentRowShape>("AdjustmentRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    number: t.exposeString("number", { nullable: true }),
    date: t.expose("date", { type: "Day" }),
    reason: t.exposeString("reason"),
    amount: t.expose("amount", { type: "Paise" }),
    status: t.expose("status", { type: AdjustmentStatus }),
    branch: t.exposeString("branch"),
    createdBy: t.exposeString("createdBy"),
  }),
})
const AdjustmentPage = definePage("AdjustmentPage", AdjustmentRow)
const AdjustmentSort = defineSort("Adjustment", ["date", "amount"])

type AdjustmentShape = Awaited<ReturnType<typeof adjustments.getAdjustment>>

const AdjustmentLine = builder
  .objectRef<AdjustmentShape["lines"][number]>("AdjustmentLine")
  .implement({
    fields: (t) => ({
      item: t.exposeString("item"),
      unit: t.exposeString("unit"),
      quantity: t.expose("quantity", { type: "Quantity" }),
      unitCost: t.expose("unitCost", { type: "Paise" }),
      batch: t.string({
        resolve: ({ batch, expiresOn = null }) =>
          batch ? describeBatch({ number: batch, expiresOn }) : "",
      }),
    }),
  })
const Adjustment = builder.objectRef<AdjustmentShape>("Adjustment").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    number: t.exposeString("number", { nullable: true }),
    date: t.expose("date", { type: "Day" }),
    reason: t.exposeString("reason"),
    amount: t.expose("amount", { type: "Paise" }),
    status: t.expose("status", { type: AdjustmentStatus }),
    branch: t.exposeString("branch"),
    account: t.exposeString("account"),
    createdBy: t.exposeString("createdBy"),
    lines: t.expose("lines", { type: [AdjustmentLine] }),
  }),
})

const AdjustmentLineInput = builder.inputType("AdjustmentLineInput", {
  fields: (t) => ({
    itemId: t.id({ required: true }),
    quantity: t.field({ type: "Quantity", required: true }),
    unitCost: t.field({ type: "Paise", required: true }),
    batch: t.string(),
    expiresOn: t.field({ type: "Day" }),
  }),
})
const AdjustmentInput = builder.inputType("AdjustmentInput", {
  fields: (t) => ({
    branchId: t.id({ required: true }),
    date: t.field({ type: "Day", required: true }),
    reason: t.string({ required: true }),
    accountId: t.id({ required: true }),
    lines: t.field({ type: [AdjustmentLineInput], required: true }),
  }),
})
const AdjustmentResult = builder
  .objectRef<Awaited<ReturnType<typeof adjustments.adjustStock>>>("AdjustmentResult")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      status: t.expose("status", { type: AdjustmentStatus }),
    }),
  })

// ---------- Transfers ----------

const TransferStatus = builder.enumType("TransferStatus", {
  values: ["sent", "received", "cancelled"] as const,
})

type TransferRowShape = Awaited<
  ReturnType<typeof transfers.listTransfers>
>["rows"][number]

const TransferRow = builder.objectRef<TransferRowShape>("TransferRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    number: t.exposeString("number"),
    isTaxInvoice: t.exposeBoolean("isTaxInvoice"),
    date: t.expose("date", { type: "Day" }),
    from: t.exposeString("from"),
    to: t.exposeString("to"),
    value: t.expose("value", { type: "Paise" }),
    tax: t.expose("tax", { type: "Paise" }),
    status: t.expose("status", { type: TransferStatus }),
  }),
})
const TransferPage = definePage("TransferPage", TransferRow)
const TransferSort = defineSort("Transfer", ["date", "value"])

type TransferShape = Awaited<ReturnType<typeof transfers.getTransfer>>

const TransferLine = builder
  .objectRef<TransferShape["lines"][number]>("TransferLine")
  .implement({
    fields: (t) => ({
      item: t.exposeString("item"),
      unit: t.exposeString("unit"),
      hsn: t.exposeString("hsn"),
      quantity: t.expose("quantity", { type: "Quantity" }),
      value: t.expose("value", { type: "Paise" }),
      gstRate: t.exposeInt("gstRate"),
      tax: t.expose("tax", { type: "Paise" }),
      batches: t.string({ resolve: (line) => batchesText(line.batches ?? []) }),
    }),
  })
const Transfer = builder.objectRef<TransferShape>("Transfer").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    number: t.exposeString("number"),
    isTaxInvoice: t.exposeBoolean("isTaxInvoice"),
    date: t.expose("date", { type: "Day" }),
    receivedOn: t.expose("receivedOn", { type: "Day", nullable: true }),
    from: t.exposeString("from"),
    to: t.exposeString("to"),
    notes: t.exposeString("notes"),
    value: t.expose("value", { type: "Paise" }),
    tax: t.expose("tax", { type: "Paise" }),
    status: t.expose("status", { type: TransferStatus }),
    createdBy: t.exposeString("createdBy"),
    canReceive: t.exposeBoolean("canReceive"),
    canCancel: t.exposeBoolean("canCancel"),
    lines: t.expose("lines", { type: [TransferLine] }),
  }),
})

const TransferLineInput = builder.inputType("TransferLineInput", {
  fields: (t) => ({
    itemId: t.id({ required: true }),
    quantity: t.field({ type: "Quantity", required: true }),
    batch: t.string({ description: "Left out, what expires first goes." }),
  }),
})
const TransferInput = builder.inputType("TransferInput", {
  fields: (t) => ({
    fromBranchId: t.id({ required: true }),
    toBranchId: t.id({ required: true }),
    date: t.field({ type: "Day", required: true }),
    notes: t.string({ required: true }),
    lines: t.field({ type: [TransferLineInput], required: true }),
  }),
})

// ---------- Operations ----------

const CostSourceEnum = builder.enumType("CostSource", { values: COST_SOURCES })
const SpreadEnum = builder.enumType("CostSpread", { values: SPREADS })
const CostChoice = builder.objectRef<extraCosts.CostChoice>("CostChoice").implement({
  fields: (t) => ({
    source: t.expose("source", { type: CostSourceEnum }),
    id: t.exposeID("id"),
    account: t.exposeString("account"),
    name: t.exposeString("name"),
    number: t.exposeString("number"),
    date: t.expose("date", { type: "Day" }),
    left: t.expose("left", { type: "Paise" }),
  }),
})
const ExtraCostInput = builder.inputType("ExtraCostInput", {
  fields: (t) => ({
    source: t.field({ type: CostSourceEnum, required: true }),
    sourceId: t.id({ required: true }),
    amount: t.field({ type: "Paise", required: true }),
    by: t.field({ type: SpreadEnum, required: true }),
    date: t.field({ type: "Day", required: true }),
  }),
})

builder.queryFields((t) => ({
  costChoices: t.field({
    type: [CostChoice],
    description: "Freight and the like that is not in the cost of any goods yet.",
    extensions: allow("bill.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      documentId: t.arg.id({ required: true }),
    },
    resolve: (_, { documentId }, context) =>
      extraCosts.listCostChoices(inside(context), check(id, documentId)),
  }),
  stockMovements: t.field({
    type: StockMovements,
    extensions: allow("item.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      itemId: t.arg.id({ required: true }),
      after: t.arg.id(),
    },
    resolve: (_, { itemId, after }, context) =>
      stock.listMovements(
        inside(context),
        check(id, itemId),
        after ? check(id, after) : null
      ),
  }),
  transferBranches: t.field({
    type: [BranchName],
    description:
      "Every branch goods can be sent to, also ones the person has no role in.",
    extensions: allow("transfer.add"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => stock.listAllBranches(inside(context)),
  }),
  adjustments: t.field({
    type: AdjustmentPage,
    extensions: allow("adjustment.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: AdjustmentSort }),
    },
    resolve: (_, args, context) => adjustments.listAdjustments(inside(context), args),
  }),
  adjustment: t.field({
    type: Adjustment,
    extensions: allow("adjustment.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) =>
      adjustments.getAdjustment(inside(context), check(id, args.id)),
  }),
  transfers: t.field({
    type: TransferPage,
    extensions: allow("transfer.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      status: t.arg({ type: TransferStatus }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: TransferSort }),
    },
    resolve: (_, args, context) => transfers.listTransfers(inside(context), args),
  }),
  transfer: t.field({
    type: Transfer,
    extensions: allow("transfer.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) =>
      transfers.getTransfer(inside(context), check(id, args.id)),
  }),
}))

builder.mutationFields((t) => ({
  addExtraCost: t.id({
    description: "Moves freight from its expense to the cost of the goods on a bill.",
    extensions: allow("bill.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      documentId: t.arg.id({ required: true }),
      values: t.arg({ type: ExtraCostInput, required: true }),
    },
    resolve: (_, { documentId, values }, context) =>
      extraCosts.addExtraCost(
        inside(context),
        check(id, documentId),
        check(extraCostSchema, values)
      ),
  }),
  cancelExtraCost: t.boolean({
    extensions: allow("bill.delete"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await extraCosts.cancelExtraCost(inside(context), check(id, args.id))
      return true
    },
  }),
  adjustStock: t.field({
    type: AdjustmentResult,
    extensions: allow("adjustment.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: AdjustmentInput, required: true }),
    },
    resolve: (_, { values }, context) =>
      adjustments.adjustStock(inside(context), check(adjustmentSchema, values)),
  }),
  withdrawAdjustment: t.boolean({
    extensions: allow("adjustment.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await adjustments.withdrawAdjustment(inside(context), check(id, args.id))
      return true
    },
  }),
  sendTransfer: t.id({
    extensions: allow("transfer.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: TransferInput, required: true }),
    },
    resolve: (_, { values }, context) =>
      transfers.sendTransfer(inside(context), check(transferSchema, values)),
  }),
  receiveTransfer: t.boolean({
    extensions: allow("transfer.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      date: t.arg({ type: "Day", required: true }),
    },
    resolve: async (_, args, context) => {
      await transfers.receiveTransfer(
        inside(context),
        check(id, args.id),
        check(tradeDate, args.date)
      )
      return true
    },
  }),
  cancelTransfer: t.boolean({
    extensions: allow("transfer.delete"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      date: t.arg({ type: "Day", required: true }),
    },
    resolve: async (_, args, context) => {
      await transfers.cancelTransfer(
        inside(context),
        check(id, args.id),
        check(tradeDate, args.date)
      )
      return true
    },
  }),
}))
