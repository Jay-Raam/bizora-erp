import "server-only"
import { z } from "zod"
import { MAX_AMOUNT } from "@/shared/money"
import { DEDUCTIONS, deductionSchema } from "@/shared/trade/deduction"
import { paymentSchema } from "@/shared/trade/document.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import { cancelDeduction, recordDeduction } from "./deductions.service"
import * as service from "./payments.service"

const id = z.uuid()

const PaymentKind = builder.enumType("PaymentKind", {
  values: ["received", "paid"] as const,
})
const PaymentStatus = builder.enumType("PaymentStatus", {
  values: ["approval", "posted", "stopped", "cancelled"] as const,
})
const CreditType = builder.enumType("CreditType", {
  values: ["payment", "note"] as const,
})

type PaymentRowShape = Awaited<ReturnType<typeof service.listPayments>>["rows"][number]

const PaymentRow = builder.objectRef<PaymentRowShape>("PaymentRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    number: t.exposeString("number", { nullable: true }),
    date: t.expose("date", { type: "Day" }),
    contact: t.exposeString("contact"),
    amount: t.expose("amount", { type: "Paise" }),
    used: t.expose("used", { type: "Paise" }),
    status: t.expose("status", { type: PaymentStatus }),
    reference: t.exposeString("reference"),
    account: t.exposeString("account"),
    branch: t.exposeString("branch"),
  }),
})
const PaymentPage = definePage("PaymentPage", PaymentRow)
const PaymentSort = defineSort("Payment", ["date", "amount", "contact"])

type PaymentShape = Awaited<ReturnType<typeof service.getPayment>>

const PaymentUse = builder
  .objectRef<PaymentShape["usedFor"][number]>("PaymentUse")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      documentId: t.exposeID("documentId"),
      number: t.exposeString("number", { nullable: true }),
      reference: t.exposeString("reference"),
      amount: t.expose("amount", { type: "Paise" }),
      undone: t.exposeBoolean("undone"),
    }),
  })
const Refund = builder.objectRef<PaymentShape["refunds"][number]>("Refund").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    date: t.expose("date", { type: "Day" }),
    amount: t.expose("amount", { type: "Paise" }),
    cancelled: t.exposeBoolean("cancelled"),
  }),
})

const Payment = builder.objectRef<PaymentShape>("Payment").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    kind: t.expose("kind", { type: PaymentKind }),
    number: t.exposeString("number", { nullable: true }),
    date: t.expose("date", { type: "Day" }),
    contactId: t.exposeID("contactId"),
    contact: t.exposeString("contact"),
    amount: t.expose("amount", { type: "Paise" }),
    used: t.expose("used", { type: "Paise" }),
    status: t.expose("status", { type: PaymentStatus }),
    reference: t.exposeString("reference"),
    account: t.exposeString("account"),
    branch: t.exposeString("branch"),
    createdBy: t.exposeString("createdBy"),
    usedFor: t.expose("usedFor", { type: [PaymentUse] }),
    refunds: t.expose("refunds", { type: [Refund] }),
    tds: t.expose("tds", {
      type: "Paise",
      description: "What the customer held back on top of the amount.",
    }),
  }),
})

const OpenDocument = builder
  .objectRef<Awaited<ReturnType<typeof service.listOpenDocuments>>[number]>(
    "OpenDocument"
  )
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      number: t.exposeString("number", { nullable: true }),
      reference: t.exposeString("reference"),
      date: t.expose("date", { type: "Day" }),
      dueDate: t.expose("dueDate", { type: "Day" }),
      branch: t.exposeString("branch"),
      total: t.expose("total", { type: "Paise" }),
      taxable: t.expose("taxable", { type: "Paise" }),
      open: t.expose("open", { type: "Paise" }),
    }),
  })

const Credit = builder
  .objectRef<Awaited<ReturnType<typeof service.listCredits>>[number]>("Credit")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      type: t.expose("type", { type: CreditType }),
      number: t.exposeString("number", { nullable: true }),
      date: t.expose("date", { type: "Day" }),
      left: t.expose("left", { type: "Paise" }),
    }),
  })

const PaymentPartInput = builder.inputType("PaymentPartInput", {
  fields: (t) => ({
    documentId: t.id({ required: true }),
    amount: t.field({ type: "Paise", required: true }),
    tds: t.field({
      type: "Paise",
      description: "Only for money received: tax that the customer held back.",
    }),
  }),
})
const DeductionEnum = builder.enumType("DeductionKind", { values: DEDUCTIONS })
const DeductionInput = builder.inputType("DeductionInput", {
  fields: (t) => ({
    kind: t.field({ type: DeductionEnum, required: true }),
    date: t.field({ type: "Day", required: true }),
    amount: t.field({ type: "Paise", required: true }),
    note: t.string({ required: true }),
  }),
})
const PaymentInput = builder.inputType("PaymentInput", {
  fields: (t) => ({
    branchId: t.id({ required: true }),
    contactId: t.id({ required: true }),
    date: t.field({ type: "Day", required: true }),
    amount: t.field({ type: "Paise", required: true }),
    accountId: t.id({ required: true }),
    reference: t.string({ required: true }),
    settles: t.field({ type: [PaymentPartInput], required: true }),
  }),
})
const PaymentResult = builder
  .objectRef<Awaited<ReturnType<typeof service.recordPayment>>>("PaymentResult")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      status: t.expose("status", { type: PaymentStatus }),
    }),
  })

// The service then checks the exact right for the kind and the branch.
const mayRead = allow(["receipt.view", "payment.view", "invoice.view", "bill.view"])
const mayWrite = allow(["receipt.add", "receipt.delete", "payment.add", "payment.delete"])

builder.queryFields((t) => ({
  payments: t.field({
    type: PaymentPage,
    extensions: mayRead,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      kind: t.arg({ type: PaymentKind, required: true }),
      contactId: t.arg.id(),
      advances: t.arg.boolean({ description: "Only money that is not used yet." }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: PaymentSort }),
    },
    resolve: (_, { contactId, ...args }, context) =>
      service.listPayments(inside(context), {
        ...args,
        contactId: contactId ? check(id, contactId) : null,
      }),
  }),
  payment: t.field({
    type: Payment,
    extensions: mayRead,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) =>
      service.getPayment(inside(context), check(id, args.id)),
  }),
  openDocuments: t.field({
    type: [OpenDocument],
    description: "Open invoices or bills of one contact, the oldest first.",
    extensions: mayRead,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      kind: t.arg({ type: PaymentKind, required: true }),
      contactId: t.arg.id({ required: true }),
    },
    resolve: (_, { kind, contactId }, context) =>
      service.listOpenDocuments(inside(context), kind, check(id, contactId)),
  }),
  credits: t.field({
    type: [Credit],
    description: "Advances and notes that could reduce this invoice or bill.",
    extensions: mayRead,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      documentId: t.arg.id({ required: true }),
    },
    resolve: (_, { documentId }, context) =>
      service.listCredits(inside(context), check(id, documentId)),
  }),
}))

builder.mutationFields((t) => ({
  recordPayment: t.field({
    type: PaymentResult,
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      kind: t.arg({ type: PaymentKind, required: true }),
      values: t.arg({ type: PaymentInput, required: true }),
    },
    resolve: (_, { kind, values }, context) =>
      service.recordPayment(inside(context), kind, check(paymentSchema, values)),
  }),
  recordDeduction: t.boolean({
    description: "Closes an invoice without money: TDS held back, or a bad debt.",
    // The service then checks the exact right for the kind and the branch.
    extensions: allow(["receipt.add", "payment.approve"]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      documentId: t.arg.id({ required: true }),
      values: t.arg({ type: DeductionInput, required: true }),
    },
    resolve: async (_, { documentId, values }, context) => {
      await recordDeduction(
        inside(context),
        check(id, documentId),
        check(deductionSchema, values)
      )
      return true
    },
  }),
  cancelDeduction: t.boolean({
    extensions: allow(["receipt.delete", "payment.approve"]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await cancelDeduction(inside(context), check(id, args.id))
      return true
    },
  }),
  refundAdvance: t.boolean({
    description: "Gives back an unused advance, or records it coming back.",
    extensions: allow(["payment.approve", "receipt.add"]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      paymentId: t.arg.id({ required: true }),
      amount: t.arg({ type: "Paise", required: true }),
      date: t.arg({ type: "Day", required: true }),
      accountId: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.refundAdvance(inside(context), check(id, args.paymentId), {
        amount: check(z.number().int().min(1, "Above 0."), args.amount),
        date: args.date,
        accountId: check(id, args.accountId),
      })
      return true
    },
  }),
  cancelRefund: t.boolean({
    extensions: allow(["payment.approve", "receipt.add"]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.cancelRefund(inside(context), check(id, args.id))
      return true
    },
  }),
  cancelPayment: t.boolean({
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.cancelPayment(inside(context), check(id, args.id))
      return true
    },
  }),
  withdrawPayment: t.boolean({
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.withdrawPayment(inside(context), check(id, args.id))
      return true
    },
  }),
  applyCredit: t.boolean({
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      documentId: t.arg.id({ required: true }),
      type: t.arg({ type: CreditType, required: true }),
      creditId: t.arg.id({ required: true }),
      amount: t.arg({ type: "Paise", required: true }),
    },
    resolve: async (_, { documentId, type, creditId, amount }, context) => {
      const source = check(id, creditId)
      await service.applyCredit(
        inside(context),
        check(id, documentId),
        type === "payment" ? { paymentId: source } : { noteId: source },
        check(z.number().min(1, "Enter an amount.").max(MAX_AMOUNT), amount)
      )
      return true
    },
  }),
}))
