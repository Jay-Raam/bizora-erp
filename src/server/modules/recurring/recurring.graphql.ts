import "server-only"
import { z } from "zod"
import { EVERY, recurringSchema, REPEATING } from "@/shared/trade/recurring"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import * as service from "./recurring.service"

const EveryEnum = builder.enumType("Every", { values: EVERY })

type Row = Awaited<ReturnType<typeof service.listRecurring>>["rows"][number]

const RecurringRow = builder.objectRef<Row>("RecurringInvoice").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    sourceId: t.exposeID("sourceId"),
    number: t.exposeString("number"),
    contact: t.exposeString("contact"),
    branch: t.exposeString("branch"),
    total: t.expose("total", { type: "Paise" }),
    every: t.expose("every", { type: EveryEnum }),
    nextOn: t.expose("nextOn", { type: "Day" }),
    endsOn: t.expose("endsOn", { type: "Day", nullable: true }),
    active: t.exposeBoolean("active"),
    lastId: t.exposeID("lastId", { nullable: true }),
    problem: t.exposeString("problem"),
  }),
})
const RecurringPage = definePage("RecurringPage", RecurringRow)
const RecurringSort = defineSort("Recurring", ["nextOn", "contact"])

const RepeatingEnum = builder.enumType("Repeating", { values: REPEATING })

const id = z.uuid()
// The service then checks the right for exactly this kind.
const mayWrite = allow(["invoice.add", "bill.add"])

builder.queryFields((t) => ({
  recurringInvoices: t.field({
    type: RecurringPage,
    description: "Invoices and bills that write a draft of themselves again and again.",
    extensions: allow(["invoice.view", "bill.view"]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      kind: t.arg({ type: RepeatingEnum, required: true }),
      sourceId: t.arg.id(),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: RecurringSort }),
    },
    resolve: (_, { sourceId, ...args }, context) =>
      service.listRecurring(inside(context), {
        ...args,
        sourceId: sourceId ? check(id, sourceId) : null,
      }),
  }),
}))

builder.mutationFields((t) => ({
  setRecurring: t.id({
    description: "Writes a draft like this invoice or bill on the days chosen.",
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      sourceId: t.arg.id({ required: true }),
      every: t.arg({ type: EveryEnum, required: true }),
      startsOn: t.arg({ type: "Day", required: true }),
      endsOn: t.arg({ type: "Day" }),
    },
    resolve: (_, { sourceId, every, startsOn, endsOn }, context) =>
      service.setRecurring(
        inside(context),
        check(id, sourceId),
        check(recurringSchema, { every, startsOn, endsOn: endsOn ?? null })
      ),
  }),
  stopRecurring: t.boolean({
    extensions: mayWrite,
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.stopRecurring(inside(context), check(id, args.id))
      return true
    },
  }),
}))
