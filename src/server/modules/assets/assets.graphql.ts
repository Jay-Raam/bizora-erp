import "server-only"
import { z } from "zod"
import {
  assetSchema,
  LEAVING,
  leavingSchema,
  monthSchema,
} from "@/shared/accounting/asset.schema"
import { METHODS } from "@/shared/accounting/depreciation"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import * as service from "./assets.service"

const MethodEnum = builder.enumType("DepreciationMethod", { values: METHODS })
const LeavingEnum = builder.enumType("AssetLeaving", { values: LEAVING })

type Row = Awaited<ReturnType<typeof service.listAssets>>["rows"][number]
const RowType = builder.objectRef<Row>("AssetRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    number: t.exposeString("number"),
    branch: t.exposeString("branch"),
    account: t.exposeString("account"),
    usedFrom: t.expose("usedFrom", { type: "Day" }),
    goneOn: t.expose("goneOn", { type: "Day", nullable: true }),
    cost: t.expose("cost", { type: "Paise" }),
    writtenOff: t.expose("writtenOff", { type: "Paise" }),
  }),
})
const AssetPage = definePage("AssetPage", RowType)
const AssetSort = defineSort("Asset", ["name", "usedFrom", "cost"])

type Overview = Awaited<ReturnType<typeof service.assetsOverview>>
const RunType = builder.objectRef<Overview["runs"][number]>("DepreciationRun").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    branchId: t.exposeID("branchId"),
    branch: t.exposeString("branch"),
    through: t.expose("through", { type: "Day" }),
    amount: t.expose("amount", { type: "Paise" }),
    assets: t.exposeInt("assets"),
    undone: t.exposeBoolean("undone"),
  }),
})
const OverviewType = builder.objectRef<Overview>("AssetsOverview").implement({
  fields: (t) => ({
    count: t.exposeInt("count"),
    cost: t.expose("cost", { type: "Paise" }),
    writtenOff: t.expose("writtenOff", { type: "Paise" }),
    runs: t.expose("runs", { type: [RunType], description: "The last ones first." }),
  }),
})

type Asset = Awaited<ReturnType<typeof service.getAsset>>
const BookingType = builder
  .objectRef<Asset["bookings"][number]>("AssetBooking")
  .implement({
    fields: (t) => ({
      runId: t.exposeID("runId"),
      through: t.expose("through", { type: "Day" }),
      amount: t.expose("amount", { type: "Paise" }),
      leaving: t.exposeBoolean("leaving"),
      undone: t.exposeBoolean("undone"),
    }),
  })
const YearType = builder.objectRef<Asset["years"][number]>("AssetYear").implement({
  fields: (t) => ({
    from: t.expose("from", { type: "Day" }),
    to: t.expose("to", { type: "Day" }),
    amount: t.expose("amount", { type: "Paise" }),
    left: t.expose("left", { type: "Paise" }),
  }),
})
const AssetType = builder.objectRef<Asset>("Asset").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    number: t.exposeString("number"),
    note: t.exposeString("note"),
    branchId: t.exposeID("branchId"),
    branch: t.exposeString("branch"),
    accountId: t.exposeID("accountId"),
    account: t.exposeString("account"),
    usedFrom: t.expose("usedFrom", { type: "Day" }),
    cost: t.expose("cost", { type: "Paise" }),
    residual: t.expose("residual", { type: "Paise" }),
    method: t.expose("method", { type: MethodEnum }),
    lifeMonths: t.exposeInt("lifeMonths", { nullable: true }),
    rate: t.exposeInt("rate", { nullable: true }),
    opening: t.expose("opening", { type: "Paise" }),
    openingOn: t.expose("openingOn", { type: "Day", nullable: true }),
    goneOn: t.expose("goneOn", { type: "Day", nullable: true }),
    goneHow: t.expose("goneHow", { type: LeavingEnum, nullable: true }),
    gonePrice: t.expose("gonePrice", { type: "Paise", nullable: true }),
    writtenOff: t.expose("writtenOff", { type: "Paise" }),
    bookings: t.expose("bookings", { type: [BookingType] }),
    years: t.expose("years", {
      type: [YearType],
      description: "What each financial year writes off, as it stands now.",
    }),
  }),
})

type Preview = Awaited<ReturnType<typeof service.previewDepreciation>>
const PreviewLine = builder
  .objectRef<Preview["lines"][number]>("DepreciationLine")
  .implement({
    fields: (t) => ({
      assetId: t.exposeID("assetId"),
      name: t.exposeString("name"),
      amount: t.expose("amount", { type: "Paise" }),
    }),
  })
const PreviewType = builder.objectRef<Preview>("DepreciationPreview").implement({
  fields: (t) => ({
    through: t.expose("through", { type: "Day" }),
    lines: t.expose("lines", { type: [PreviewLine] }),
    total: t.expose("total", { type: "Paise" }),
  }),
})

const AssetInput = builder.inputType("AssetInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    number: t.string({ required: true }),
    note: t.string({ required: true }),
    branchId: t.id({ required: true }),
    accountId: t.id({ required: true }),
    usedFrom: t.field({ type: "Day", required: true }),
    cost: t.field({ type: "Paise", required: true }),
    residual: t.field({ type: "Paise", required: true }),
    method: t.field({ type: MethodEnum, required: true }),
    lifeMonths: t.int(),
    rate: t.int({ description: "In hundredths of a percent." }),
    opening: t.field({ type: "Paise", required: true }),
    openingOn: t.field({ type: "Day" }),
  }),
})
const LeavingInput = builder.inputType("AssetLeavingInput", {
  fields: (t) => ({
    date: t.field({ type: "Day", required: true }),
    how: t.field({ type: LeavingEnum, required: true }),
    price: t.field({
      type: "Paise",
      required: true,
      description: "Without GST, when there is an invoice.",
    }),
    accountId: t.id({ description: "Where the money came in." }),
  }),
})

const id = z.uuid()
const at = { type: PlaceInput, required: true } as const

builder.queryFields((t) => ({
  assets: t.field({
    type: AssetPage,
    extensions: allow("asset.view"),
    args: {
      at: t.arg(at),
      gone: t.arg.boolean({ description: "Those that were sold or thrown away." }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: AssetSort }),
    },
    resolve: (_, args, context) => service.listAssets(inside(context), args),
  }),
  assetsOverview: t.field({
    type: OverviewType,
    extensions: allow("asset.view"),
    args: { at: t.arg(at) },
    resolve: (_, __, context) => service.assetsOverview(inside(context)),
  }),
  asset: t.field({
    type: AssetType,
    extensions: allow("asset.view"),
    args: { at: t.arg(at), id: t.arg.id({ required: true }) },
    resolve: (_, args, context) => service.getAsset(inside(context), check(id, args.id)),
  }),
  depreciationPreview: t.field({
    type: PreviewType,
    description: "What one branch has still to book until the end of a month.",
    extensions: allow("asset.view"),
    args: {
      at: t.arg(at),
      branchId: t.arg.id({ required: true }),
      month: t.arg.string({ required: true }),
    },
    resolve: (_, { branchId, month }, context) =>
      service.previewDepreciation(
        inside(context),
        check(id, branchId),
        check(monthSchema, month)
      ),
  }),
}))

builder.mutationFields((t) => ({
  saveAsset: t.id({
    description:
      "Leave the id out for a new one. It posts nothing: the purchase is a bill.",
    extensions: allow(["asset.add", "asset.edit"]),
    args: {
      at: t.arg(at),
      id: t.arg.id(),
      values: t.arg({ type: AssetInput, required: true }),
    },
    resolve: (_, args, context) =>
      service.saveAsset(
        inside(context),
        args.id ? check(id, args.id) : null,
        check(assetSchema, {
          ...args.values,
          lifeMonths: args.values.lifeMonths ?? null,
          rate: args.values.rate ?? null,
          openingOn: args.values.openingOn ?? null,
        })
      ),
  }),
  bookDepreciation: t.id({
    extensions: allow("asset.edit"),
    args: {
      at: t.arg(at),
      branchId: t.arg.id({ required: true }),
      month: t.arg.string({ required: true }),
    },
    resolve: (_, { branchId, month }, context) =>
      service.bookDepreciation(
        inside(context),
        check(id, branchId),
        check(monthSchema, month)
      ),
  }),
  takeOutAsset: t.boolean({
    description: "For one that was sold or thrown away.",
    extensions: allow("asset.edit"),
    args: {
      at: t.arg(at),
      id: t.arg.id({ required: true }),
      values: t.arg({ type: LeavingInput, required: true }),
    },
    resolve: async (_, args, context) => {
      await service.takeOut(
        inside(context),
        check(id, args.id),
        check(leavingSchema, { ...args.values, accountId: args.values.accountId ?? null })
      )
      return true
    },
  }),
  undoAssetRun: t.boolean({
    description: "Takes back one booking, or brings back an asset that left.",
    extensions: allow("asset.delete"),
    args: { at: t.arg(at), id: t.arg.id({ required: true }) },
    resolve: async (_, args, context) => {
      await service.undoRun(inside(context), check(id, args.id))
      return true
    },
  }),
}))
