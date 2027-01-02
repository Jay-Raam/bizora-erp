import "server-only"
import { z } from "zod"
import { counterSaleSchema, PAY_MODES } from "@/shared/trade/counter"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as service from "./counter.service"

const PayMode = builder.enumType("PayMode", { values: PAY_MODES })

const SoldType = builder.objectRef<service.Sold>("CounterSold").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    documentId: t.exposeID("documentId"),
    total: t.expose("total", { type: "Paise", description: "Of the invoice." }),
    payable: t.expose("payable", {
      type: "Paise",
      description: "Cash is rounded to the nearest rupee.",
    }),
    change: t.expose("change", { type: "Paise" }),
  }),
})
const SaleType = builder.objectRef<service.CounterDaySale>("CounterSale").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    documentId: t.exposeID("documentId"),
    number: t.exposeString("number"),
    customer: t.exposeString("customer"),
    isWalkIn: t.exposeBoolean("isWalkIn"),
    mode: t.expose("mode", { type: PayMode }),
    payable: t.expose("payable", { type: "Paise" }),
    given: t.expose("given", { type: "Paise", nullable: true }),
    at: t.expose("at", { type: "DateTime" }),
    soldBy: t.exposeString("soldBy"),
    cancelled: t.exposeBoolean("cancelled"),
  }),
})
const LineInput = builder.inputType("CounterLineInput", {
  fields: (t) => ({
    itemId: t.id({ required: true }),
    quantity: t.field({ type: "Quantity", required: true }),
    rate: t.field({ type: "Paise", required: true }),
  }),
})
const SaleInput = builder.inputType("CounterSaleInput", {
  fields: (t) => ({
    id: t.id({ required: true, description: "Made once for each sale." }),
    branchId: t.id({ required: true }),
    contactId: t.id(),
    lines: t.field({ type: [LineInput], required: true }),
    discount: t.int({ required: true }),
    mode: t.field({ type: PayMode, required: true }),
    accountId: t.id({ required: true }),
    payable: t.field({ type: "Paise", required: true }),
    given: t.field({ type: "Paise" }),
  }),
})

builder.queryField("counterDay", (t) =>
  t.field({
    type: [SaleType],
    description: "What was sold at the counter on one day, the last first.",
    extensions: allow("receipt.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      date: t.arg({ type: "Day", required: true }),
    },
    resolve: (_, { date }, context) => service.counterDay(inside(context), date),
  })
)

builder.mutationFields((t) => ({
  sellAtCounter: t.field({
    type: SoldType,
    description: "The invoice and its money in one step.",
    // The service then asks for the right to write invoices as well.
    extensions: allow("receipt.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: SaleInput, required: true }),
    },
    resolve: (_, { values }, context) =>
      service.sellAtCounter(
        inside(context),
        check(counterSaleSchema, {
          ...values,
          contactId: values.contactId ?? null,
          given: values.given ?? null,
        })
      ),
  }),
  cancelCounterSale: t.boolean({
    description: "Takes back the invoice, the money and the goods.",
    extensions: allow("receipt.delete"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.cancelCounterSale(inside(context), check(z.uuid(), args.id))
      return true
    },
  }),
}))
