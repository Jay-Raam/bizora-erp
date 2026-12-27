import "server-only"
import { z } from "zod"
import { journalSchema } from "@/shared/accounting/journal.schema"
import { JOURNAL_STATUSES, type JournalStatus } from "../../db/schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import * as service from "./journals.service"

const JournalStatusEnum = builder.enumType("JournalStatus", { values: JOURNAL_STATUSES })

type JournalRowShape = {
  id: string
  date: string
  memo: string
  amount: number
  status: JournalStatus
  number: string | null
  branch: string
  createdBy: string
}

const JournalRow = builder.objectRef<JournalRowShape>("JournalRow").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    date: t.expose("date", { type: "Day" }),
    memo: t.exposeString("memo"),
    amount: t.expose("amount", { type: "Paise" }),
    status: t.expose("status", { type: JournalStatusEnum }),
    number: t.exposeString("number", { nullable: true }),
    branch: t.exposeString("branch"),
    createdBy: t.exposeString("createdBy"),
  }),
})
const JournalPage = definePage("JournalPage", JournalRow)
const JournalSort = defineSort("Journal", ["date", "amount", "memo"])

type JournalShape = Awaited<ReturnType<typeof service.getJournal>>

const JournalLineType = builder
  .objectRef<JournalShape["lines"][number]>("JournalLine")
  .implement({
    fields: (t) => ({
      accountId: t.exposeID("accountId"),
      account: t.exposeString("account"),
      debit: t.expose("debit", { type: "Paise" }),
      credit: t.expose("credit", { type: "Paise" }),
      note: t.exposeString("note"),
    }),
  })

const JournalLink = builder
  .objectRef<{ number: string; journalId: string }>("JournalLink")
  .implement({
    fields: (t) => ({
      number: t.exposeString("number"),
      journalId: t.exposeID("journalId"),
    }),
  })

const JournalType = builder.objectRef<JournalShape>("Journal").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    branchId: t.exposeID("branchId"),
    branch: t.exposeString("branch"),
    date: t.expose("date", { type: "Day" }),
    memo: t.exposeString("memo"),
    amount: t.expose("amount", { type: "Paise" }),
    status: t.expose("status", { type: JournalStatusEnum }),
    number: t.exposeString("number", { nullable: true }),
    createdBy: t.exposeString("createdBy"),
    lines: t.expose("lines", { type: [JournalLineType] }),
    reverses: t.expose("reverses", { type: JournalLink, nullable: true }),
    reversedBy: t.expose("reversedBy", { type: JournalLink, nullable: true }),
  }),
})

const JournalLineInput = builder.inputType("JournalLineInput", {
  fields: (t) => ({
    accountId: t.id({ required: true }),
    debit: t.field({ type: "Paise", required: true }),
    credit: t.field({ type: "Paise", required: true }),
    note: t.string({ required: true }),
  }),
})

const JournalInput = builder.inputType("JournalInput", {
  fields: (t) => ({
    branchId: t.id({ required: true }),
    date: t.field({ type: "Day", required: true }),
    memo: t.string({ required: true }),
    lines: t.field({ type: [JournalLineInput], required: true }),
  }),
})

builder.queryFields((t) => ({
  journals: t.field({
    type: JournalPage,
    extensions: allow("journal.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: JournalSort }),
      status: t.arg({ type: JournalStatusEnum }),
    },
    resolve: (_, args, context) => service.listJournals(inside(context), args),
  }),
  journal: t.field({
    type: JournalType,
    extensions: allow("journal.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, { id }, context) =>
      service.getJournal(inside(context), check(z.uuid(), id)),
  }),
}))

builder.mutationFields((t) => ({
  saveJournal: t.id({
    description: "Leave the id out for a new journal.",
    extensions: allow(["journal.add", "journal.edit"]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id(),
      values: t.arg({ type: JournalInput, required: true }),
    },
    resolve: (_, { id, values }, context) =>
      service.saveJournal(
        inside(context),
        id ? check(z.uuid(), id) : null,
        check(journalSchema, values)
      ),
  }),
  submitJournal: t.field({
    type: JournalStatusEnum,
    description: "Sends it for approval, or posts it when no rule covers it.",
    extensions: allow("journal.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: (_, { id }, context) =>
      service.submitJournal(inside(context), check(z.uuid(), id)),
  }),
  withdrawJournal: t.boolean({
    extensions: allow("journal.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, { id }, context) => {
      await service.withdrawJournal(inside(context), check(z.uuid(), id))
      return true
    },
  }),
  discardJournal: t.boolean({
    extensions: allow("journal.delete"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, { id }, context) => {
      await service.discardJournal(inside(context), check(z.uuid(), id))
      return true
    },
  }),
  reverseJournal: t.id({
    description: "Returns the draft that cancels it.",
    extensions: allow("journal.delete"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      date: t.arg({ type: "Day", required: true }),
    },
    resolve: (_, { id, date }, context) =>
      service.reverseJournal(inside(context), check(z.uuid(), id), date),
  }),
}))
