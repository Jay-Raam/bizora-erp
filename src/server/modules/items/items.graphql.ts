import "server-only"
import { z } from "zod"
import { itemSchema } from "@/shared/trade/item.schema"
import { rightFor } from "@/shared/permissions"
import { ALL_DOCUMENT_KINDS } from "@/shared/trade/document-kinds"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import * as service from "./items.service"

const ItemKind = builder.enumType("ItemKind", { values: ["goods", "service"] as const })

type ItemRowShape = Awaited<ReturnType<typeof service.listItems>>["rows"][number]

const ItemRow = builder.objectRef<ItemRowShape>("ItemRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    code: t.exposeString("code"),
    name: t.exposeString("name"),
    kind: t.expose("kind", { type: ItemKind }),
    unit: t.exposeString("unit"),
    hsn: t.exposeString("hsn"),
    barcode: t.exposeString("barcode"),
    saleRate: t.expose("saleRate", { type: "Paise" }),
    purchaseRate: t.expose("purchaseRate", {
      type: "Paise",
      nullable: true,
      description: "Only for people who may see purchases.",
    }),
    tracksStock: t.exposeBoolean("tracksStock"),
    reorderLevel: t.expose("reorderLevel", { type: "Quantity" }),
    closed: t.boolean({ resolve: (item) => item.closedAt !== null }),
    gstRate: t.exposeInt("gstRate"),
    stock: t.expose("stock", { type: "Quantity" }),
    value: t.expose("value", { type: "Paise", nullable: true }),
  }),
})
const ItemPage = definePage("ItemPage", ItemRow)
const ItemSort = defineSort("Item", ["name", "code", "stock"])

type ItemShape = Awaited<ReturnType<typeof service.getItem>>

const ItemBranch = builder
  .objectRef<ItemShape["branches"][number]>("ItemBranch")
  .implement({
    fields: (t) => ({
      branchId: t.exposeID("branchId"),
      branch: t.exposeString("branch"),
      quantity: t.expose("quantity", { type: "Quantity" }),
      value: t.expose("value", { type: "Paise", nullable: true }),
    }),
  })
const ItemGstRate = builder
  .objectRef<ItemShape["gstRates"][number]>("ItemGstRate")
  .implement({
    fields: (t) => ({
      startsOn: t.expose("startsOn", { type: "Day" }),
      rate: t.exposeInt("rate"),
    }),
  })

const ItemType = builder.objectRef<ItemShape>("Item").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    code: t.exposeString("code"),
    name: t.exposeString("name"),
    kind: t.expose("kind", { type: ItemKind }),
    unit: t.exposeString("unit"),
    hsn: t.exposeString("hsn"),
    barcode: t.exposeString("barcode"),
    saleRate: t.expose("saleRate", { type: "Paise" }),
    purchaseRate: t.expose("purchaseRate", { type: "Paise", nullable: true }),
    tracksStock: t.exposeBoolean("tracksStock"),
    reorderLevel: t.expose("reorderLevel", { type: "Quantity" }),
    closed: t.boolean({ resolve: (item) => item.closedAt !== null }),
    gstRates: t.expose("gstRates", { type: [ItemGstRate], description: "Newest first." }),
    branches: t.expose("branches", { type: [ItemBranch] }),
  }),
})

const ItemInput = builder.inputType("ItemInput", {
  fields: (t) => ({
    code: t.string({ required: true }),
    name: t.string({ required: true }),
    kind: t.field({ type: ItemKind, required: true }),
    unit: t.string({ required: true }),
    hsn: t.string({ required: true }),
    barcode: t.string({ description: "Left out, it stays as it was." }),
    saleRate: t.field({ type: "Paise", required: true }),
    purchaseRate: t.field({ type: "Paise", required: true }),
    tracksStock: t.boolean({ required: true }),
    reorderLevel: t.field({ type: "Quantity", required: true }),
    gstRate: t.int({ required: true }),
    gstFrom: t.field({ type: "Day", required: true }),
  }),
})

// Whoever writes documents chooses items there. Stock itself needs the right to see items.
const mayRead = allow([
  "item.view",
  "adjustment.add",
  "transfer.add",
  ...ALL_DOCUMENT_KINDS.flatMap((kind) =>
    (["add", "edit"] as const).flatMap((action) => rightFor(kind, action) ?? [])
  ),
])

builder.queryFields((t) => ({
  items: t.field({
    type: ItemPage,
    extensions: mayRead,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      on: t.arg({ type: "Day", required: true, description: "The day for GST rates." }),
      ids: t.arg.idList(),
      closed: t.arg.boolean(),
      low: t.arg.boolean({ description: "Only items to order again." }),
      scanned: t.arg.string({ description: "Exactly this barcode or code." }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: ItemSort }),
    },
    resolve: (_, { ids, scanned, ...args }, context) =>
      service.listItems(inside(context), {
        ...args,
        scanned: scanned ? check(z.string().trim().max(100), scanned) : null,
        ids: ids ? check(z.array(z.uuid()).min(1).max(100), ids) : null,
      }),
  }),
  item: t.field({
    type: ItemType,
    extensions: mayRead,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, { id }, context) =>
      service.getItem(inside(context), check(z.uuid(), id)),
  }),
}))

builder.mutationFields((t) => ({
  saveItem: t.id({
    description: "Leave the id out for a new item.",
    extensions: allow(["item.add", "item.edit"]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id(),
      values: t.arg({ type: ItemInput, required: true }),
    },
    resolve: (_, { id, values }, context) =>
      service.saveItem(
        inside(context),
        id ? check(z.uuid(), id) : null,
        check(itemSchema, values)
      ),
  }),
  setItemClosed: t.boolean({
    extensions: allow("item.delete"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      closed: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { id, closed }, context) => {
      await service.setItemClosed(inside(context), check(z.uuid(), id), closed)
      return true
    },
  }),
}))
