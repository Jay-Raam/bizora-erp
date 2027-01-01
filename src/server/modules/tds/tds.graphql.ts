import "server-only"
import { z } from "zod"
import { tdsPaymentSchema } from "@/shared/trade/tds.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as service from "./tds.service"
import { TdsKindEnum } from "./tds-kind"

type Year = Awaited<ReturnType<typeof service.listTds>>
type Month = Year["months"][number]

const yearSchema = z.number().int().min(2026).max(2100)
const quarterSchema = z.number().int().min(1).max(4)

const KindType = builder.objectRef<Month["kinds"][number]>("TdsOfKind").implement({
  fields: (t) => ({
    kind: t.expose("kind", { type: TdsKindEnum }),
    code: t.exposeString("code", { description: "To choose on the income tax portal." }),
    bills: t.exposeInt("bills"),
    tax: t.expose("tax", { type: "Paise" }),
  }),
})
const MonthType = builder.objectRef<Month>("TdsMonth").implement({
  fields: (t) => ({
    month: t.exposeString("month"),
    deducted: t.expose("deducted", { type: "Paise" }),
    paid: t.expose("paid", { type: "Paise" }),
    left: t.expose("left", {
      type: "Paise",
      description: "Below zero when a bill was changed after its tax was paid.",
    }),
    dueOn: t.expose("dueOn", { type: "Day" }),
    kinds: t.expose("kinds", { type: [KindType] }),
  }),
})
const PaymentType = builder.objectRef<Year["payments"][number]>("TdsPayment").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    month: t.exposeString("month"),
    date: t.expose("date", { type: "Day" }),
    amount: t.expose("amount", { type: "Paise" }),
    account: t.exposeString("account"),
    bsrCode: t.exposeString("bsrCode"),
    challan: t.exposeString("challan"),
    cancelled: t.exposeBoolean("cancelled"),
  }),
})
const YearType = builder.objectRef<Year>("TdsYear").implement({
  fields: (t) => ({
    months: t.expose("months", { type: [MonthType] }),
    payments: t.expose("payments", { type: [PaymentType] }),
  }),
})
const PaymentInput = builder.inputType("TdsPaymentInput", {
  fields: (t) => ({
    month: t.string({ required: true }),
    amount: t.field({ type: "Paise", required: true }),
    date: t.field({ type: "Day", required: true }),
    branchId: t.id({ required: true }),
    accountId: t.id({ required: true }),
    bsrCode: t.string({ required: true }),
    challan: t.string({ required: true }),
  }),
})

builder.queryField("tdsYear", (t) =>
  t.field({
    type: YearType,
    description: "Tax held back from vendors, and what was paid to the government.",
    extensions: allow("tds.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      year: t.arg.int({ required: true }),
    },
    resolve: (_, { year }, context) =>
      service.listTds(inside(context), check(yearSchema, year)),
  })
)

builder.mutationFields((t) => ({
  payTds: t.id({
    extensions: allow("tds.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: PaymentInput, required: true }),
    },
    resolve: (_, { values }, context) =>
      service.payTds(inside(context), check(tdsPaymentSchema, values)),
  }),
  cancelTdsPayment: t.boolean({
    extensions: allow("tds.delete"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, { id }, context) => {
      await service.cancelTdsPayment(inside(context), check(z.uuid(), id))
      return true
    },
  }),
  tdsBillsFile: t.string({
    description: "Every bill of a quarter with its tax, each PAN in full.",
    // Holds full tax numbers, like the file of the salaries.
    extensions: allow("tds.view", { proof: true, heavy: true }),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      year: t.arg.int({ required: true }),
      quarter: t.arg.int({ required: true }),
    },
    resolve: (_, { year, quarter }, context) =>
      service.tdsBillsFile(
        inside(context),
        check(yearSchema, year),
        check(quarterSchema, quarter)
      ),
  }),
}))
