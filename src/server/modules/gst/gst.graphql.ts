import "server-only"
import { z } from "zod"
import { isTaxMonth } from "@/shared/gst-returns/periods"
import type { TaxAmounts } from "@/shared/gst-returns/set-off"
import { REPORTS_AT_ONCE, vendorReportSchema } from "@/shared/gst-returns/vendor-report"
import { MAX_AMOUNT } from "@/shared/money"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { ReportTable } from "../reports/report-types"
import * as matching from "./matching.service"
import * as returns from "./returns.service"

const FormEnum = builder.enumType("GstForm", {
  values: { GSTR1: { value: "GSTR-1" }, GSTR3B: { value: "GSTR-3B" } } as const,
})
const CheckLevel = builder.enumType("CheckLevel", {
  values: ["error", "warning"] as const,
})
const MatchResultEnum = builder.enumType("MatchResult", {
  values: matching.MATCH_RESULTS,
})

const monthSchema = z.string().refine(isTaxMonth, "Choose a month.")
const creditSchema = z.number().int().min(0, "0 or more.").max(MAX_AMOUNT)
const openingSchema = z.object({
  igst: creditSchema,
  cgst: creditSchema,
  sgst: creditSchema,
})
const reasonSchema = z.string().trim().min(3, "Say why.").max(300)
const referenceSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{10,20}$/, "Enter the acknowledgement number (ARN) from the portal.")

// ---------- Returns ----------

const FiledReturn = builder
  .objectRef<NonNullable<returns.CalendarEntry["filed"]>>("FiledReturn")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      on: t.expose("on", { type: "Day" }),
      reference: t.exposeString("reference"),
      by: t.exposeString("by"),
    }),
  })
const CalendarEntry = builder
  .objectRef<returns.CalendarEntry>("GstCalendarEntry")
  .implement({
    fields: (t) => ({
      gstin: t.exposeString("gstin"),
      branches: t.exposeString("branches"),
      form: t.expose("form", { type: FormEnum }),
      month: t.exposeString("month"),
      label: t.exposeString("label"),
      quarterly: t.exposeBoolean("quarterly"),
      dueOn: t.expose("dueOn", { type: "Day" }),
      filed: t.expose("filed", { type: FiledReturn, nullable: true }),
    }),
  })

const Taxes = builder.objectRef<TaxAmounts>("Taxes").implement({
  fields: (t) => ({
    igst: t.expose("igst", { type: "Paise" }),
    cgst: t.expose("cgst", { type: "Paise" }),
    sgst: t.expose("sgst", { type: "Paise" }),
  }),
})
const TaxesInput = builder.inputType("TaxesInput", {
  fields: (t) => ({
    igst: t.field({ type: "Paise", required: true }),
    cgst: t.field({ type: "Paise", required: true }),
    sgst: t.field({ type: "Paise", required: true }),
  }),
})
const Check = builder.objectRef<returns.ReturnCheck>("ReturnCheck").implement({
  fields: (t) => ({
    level: t.expose("level", { type: CheckLevel }),
    text: t.exposeString("text"),
    link: t.exposeString("link", { nullable: true }),
  }),
})
const FiledInfo = builder
  .objectRef<NonNullable<returns.GstReturnView["filed"]>>("FiledInfo")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      on: t.expose("on", { type: "Day" }),
      reference: t.exposeString("reference"),
      canUndo: t.exposeBoolean("canUndo"),
    }),
  })
const GstReturn = builder.objectRef<returns.GstReturnView>("GstReturn").implement({
  fields: (t) => ({
    form: t.expose("form", { type: FormEnum }),
    gstin: t.exposeString("gstin"),
    month: t.exposeString("month"),
    label: t.exposeString("label"),
    dueOn: t.expose("dueOn", { type: "Day" }),
    tables: t.expose("tables", { type: [ReportTable] }),
    notes: t.exposeStringList("notes"),
    shortened: t.exposeBoolean("shortened"),
    checks: t.expose("checks", { type: [Check] }),
    filed: t.expose("filed", { type: FiledInfo, nullable: true }),
    openingKnown: t.exposeBoolean("openingKnown", {
      description:
        "False when no return of the month before says how much credit is left.",
    }),
    opening: t.expose("opening", { type: Taxes }),
  }),
})

// ---------- Matching ----------

type MatchedShape = matching.MatchedDocument
const DocumentAmounts = builder
  .objectRef<NonNullable<MatchedShape["booksSay"]>>("DocumentAmounts")
  .implement({
    fields: (t) => ({
      taxable: t.expose("taxable", { type: "Paise" }),
      tax: t.expose("tax", { type: "Paise" }),
    }),
  })
const MatchedDocument = builder.objectRef<MatchedShape>("MatchedDocument").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    result: t.expose("result", { type: MatchResultEnum }),
    vendor: t.exposeString("vendor"),
    number: t.exposeString("number"),
    date: t.expose("date", { type: "Day" }),
    vendorSays: t.expose("vendorSays", { type: DocumentAmounts, nullable: true }),
    booksSay: t.expose("booksSay", { type: DocumentAmounts, nullable: true }),
    claimable: t.exposeBoolean("claimable"),
    link: t.exposeString("link", { nullable: true }),
  }),
})
const PurchaseMatch = builder
  .objectRef<Awaited<ReturnType<typeof matching.matchPurchases>>>("PurchaseMatch")
  .implement({
    fields: (t) => ({
      hasFile: t.exposeBoolean("hasFile"),
      documents: t.expose("documents", { type: [MatchedDocument] }),
    }),
  })
const VendorReportInput = builder.inputType("VendorReportInput", {
  fields: (t) => ({
    kind: t.string({ required: true }),
    vendorGstin: t.string({ required: true }),
    vendorName: t.string({ required: true }),
    number: t.string({ required: true }),
    date: t.field({ type: "Day", required: true }),
    taxable: t.field({ type: "Paise", required: true }),
    cgst: t.field({ type: "Paise", required: true }),
    sgst: t.field({ type: "Paise", required: true }),
    igst: t.field({ type: "Paise", required: true }),
    claimable: t.boolean({ required: true }),
  }),
})

// ---------- Operations ----------

builder.queryFields((t) => ({
  gstCalendar: t.field({
    type: [CalendarEntry],
    extensions: allow("gstReturn.view"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => returns.listReturns(inside(context)),
  }),
  gstReturn: t.field({
    type: GstReturn,
    extensions: allow("gstReturn.view", { heavy: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      gstin: t.arg.string({ required: true }),
      form: t.arg({ type: FormEnum, required: true }),
      month: t.arg.string({ required: true }),
      opening: t.arg({ type: TaxesInput }),
    },
    resolve: (_, { gstin, form, month, opening }, context) =>
      returns.getReturn(inside(context), {
        gstin,
        form,
        month: check(monthSchema, month),
        opening: opening ? check(openingSchema, opening) : null,
      }),
  }),
  purchaseMatch: t.field({
    type: PurchaseMatch,
    description: "Our bills beside what the vendors reported (GSTR-2B).",
    extensions: allow("gstMatching.view", { heavy: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      gstin: t.arg.string({ required: true }),
      month: t.arg.string({ required: true }),
    },
    resolve: (_, { gstin, month }, context) =>
      matching.matchPurchases(inside(context), gstin, check(monthSchema, month)),
  }),
}))

builder.mutationFields((t) => ({
  setGstQuarterly: t.boolean({
    description: "Whether a GSTIN files its returns each quarter.",
    extensions: allow("gstReturn.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      gstin: t.arg.string({ required: true }),
      quarterly: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { gstin, quarterly }, context) => {
      await returns.setQuarterly(inside(context), gstin, quarterly)
      return true
    },
  }),
  markReturnFiled: t.boolean({
    description: "Locks the month. The filing itself happens on the government's portal.",
    extensions: allow("gstReturn.edit", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      gstin: t.arg.string({ required: true }),
      form: t.arg({ type: FormEnum, required: true }),
      month: t.arg.string({ required: true }),
      opening: t.arg({ type: TaxesInput }),
      filedOn: t.arg({ type: "Day", required: true }),
      reference: t.arg.string({ required: true }),
    },
    resolve: async (_, { opening, ...args }, context) => {
      await returns.markFiled(inside(context), {
        gstin: args.gstin,
        form: args.form,
        filedOn: args.filedOn,
        month: check(monthSchema, args.month),
        opening: opening ? check(openingSchema, opening) : null,
        reference: check(z.object({ reference: referenceSchema }), args).reference,
      })
      return true
    },
  }),
  undoReturnFiled: t.boolean({
    extensions: allow("gstReturn.edit", { proof: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      reason: t.arg.string({ required: true }),
    },
    resolve: async (_, args, context) => {
      const { reason } = check(z.object({ reason: reasonSchema }), args)
      await returns.undoFiled(inside(context), check(z.uuid(), args.id), reason)
      return true
    },
  }),
  gstr1File: t.string({
    description: "The GSTR-1 as a file for the government's offline tool.",
    extensions: allow("gstReturn.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      gstin: t.arg.string({ required: true }),
      month: t.arg.string({ required: true }),
    },
    resolve: (_, { gstin, month }, context) =>
      returns.getGstr1File(inside(context), gstin, check(monthSchema, month)),
  }),
  saveVendorReports: t.boolean({
    description: "Keeps the documents of a GSTR-2B file, some hundred at a time.",
    extensions: allow("gstMatching.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      gstin: t.arg.string({ required: true }),
      month: t.arg.string({ required: true }),
      reports: t.arg({ type: [VendorReportInput], required: true }),
      isFirst: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { gstin, month, reports, isFirst }, context) => {
      await matching.saveVendorReports(
        inside(context),
        gstin,
        check(monthSchema, month),
        check(z.array(vendorReportSchema).max(REPORTS_AT_ONCE), reports),
        isFirst
      )
      return true
    },
  }),
}))
