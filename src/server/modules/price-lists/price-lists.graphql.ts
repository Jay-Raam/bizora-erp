import "server-only"
import { z } from "zod"
import { rightFor } from "@/shared/permissions"
import { ALL_DOCUMENT_KINDS, DOCUMENT_KINDS } from "@/shared/trade/document-kinds"
import { listRateSchema, priceListSchema } from "@/shared/trade/price-list.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as service from "./price-lists.service"

type Row = Awaited<ReturnType<typeof service.listPriceLists>>[number]
type List = Awaited<ReturnType<typeof service.getPriceList>>

const RowType = builder.objectRef<Row>("PriceListRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    change: t.exposeInt("change", {
      description: "In hundredths of a percent: -1000 is 10% below the normal rate.",
    }),
    closed: t.exposeBoolean("closed"),
    customers: t.exposeInt("customers"),
    ownRates: t.exposeInt("ownRates"),
  }),
})
const RateType = builder.objectRef<List["rates"][number]>("PriceListRate").implement({
  fields: (t) => ({
    itemId: t.exposeID("itemId"),
    code: t.exposeString("code"),
    name: t.exposeString("name"),
    unit: t.exposeString("unit"),
    normal: t.expose("normal", { type: "Paise" }),
    rate: t.expose("rate", { type: "Paise" }),
  }),
})
const ListType = builder.objectRef<List>("PriceList").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    change: t.exposeInt("change"),
    closed: t.exposeBoolean("closed"),
    customers: t.exposeInt("customers"),
    mayChange: t.exposeBoolean("mayChange"),
    rates: t.expose("rates", {
      type: [RateType],
      description: "The items that have a rate of their own.",
    }),
  }),
})
const CustomerRate = builder
  .objectRef<{ itemId: string; rate: number; packSize: number | null }>("CustomerRate")
  .implement({
    fields: (t) => ({
      itemId: t.exposeID("itemId"),
      rate: t.expose("rate", { type: "Paise", description: "For one of its own unit." }),
      packSize: t.expose("packSize", { type: "Quantity", nullable: true }),
    }),
  })
const ListInput = builder.inputType("PriceListInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    change: t.int({ required: true }),
  }),
})

const id = z.uuid()
const sellers = ALL_DOCUMENT_KINDS.filter(
  (kind) => DOCUMENT_KINDS[kind].side === "sales"
).flatMap((kind) =>
  (["add", "edit"] as const).flatMap((action) => rightFor(kind, action) ?? [])
)

builder.queryFields((t) => ({
  priceLists: t.field({
    type: [RowType],
    // Whoever looks after customers chooses one there.
    extensions: allow(["item.view", "customer.add", "customer.edit", ...sellers]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      withClosed: t.arg.boolean(),
    },
    resolve: (_, { withClosed }, context) =>
      service.listPriceLists(inside(context), withClosed ?? false),
  }),
  priceList: t.field({
    type: ListType,
    extensions: allow("item.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, args, context) =>
      service.getPriceList(inside(context), check(id, args.id)),
  }),
  customerRates: t.field({
    type: [CustomerRate],
    description:
      "What these items cost one customer, with their price list. Without one, the normal rates.",
    extensions: allow(sellers),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      contactId: t.arg.id(),
      itemIds: t.arg.idList({ required: true }),
    },
    resolve: (_, { contactId, itemIds }, context) =>
      service.ratesFor(
        inside(context),
        contactId ? check(id, contactId) : null,
        check(z.array(id).min(1).max(100), itemIds)
      ),
  }),
}))

// The service then asks for the right in every branch.
const mayChange = allow("item.edit")

builder.mutationFields((t) => ({
  savePriceList: t.id({
    description: "Leave the id out for a new one.",
    extensions: mayChange,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id(),
      values: t.arg({ type: ListInput, required: true }),
    },
    resolve: (_, args, context) =>
      service.savePriceList(
        inside(context),
        args.id ? check(id, args.id) : null,
        check(priceListSchema, args.values)
      ),
  }),
  setListRate: t.boolean({
    description: "Without a rate, the item follows the rest of the list again.",
    extensions: mayChange,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      itemId: t.arg.id({ required: true }),
      rate: t.arg({ type: "Paise" }),
    },
    resolve: async (_, args, context) => {
      const rate = args.rate === null || args.rate === undefined ? null : args.rate
      await service.setListRate(
        inside(context),
        check(id, args.id),
        check(id, args.itemId),
        rate === null ? null : check(listRateSchema, rate)
      )
      return true
    },
  }),
  setPriceListClosed: t.boolean({
    extensions: mayChange,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      closed: t.arg.boolean({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.setPriceListClosed(inside(context), check(id, args.id), args.closed)
      return true
    },
  }),
}))
