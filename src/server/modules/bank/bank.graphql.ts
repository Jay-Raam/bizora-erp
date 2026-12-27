import "server-only"
import { z } from "zod"
import {
  bankEntrySchema,
  bankMatchSchema,
  loadLinesSchema,
  MATCHES_AT_ONCE,
} from "@/shared/bank/bank.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import { SUGGESTION_REASONS } from "./bank.rules"
import * as matching from "./matching.service"
import * as statements from "./statements.service"

const BankAccount = builder.objectRef<statements.BankAccount>("BankAccount").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    code: t.exposeString("code"),
    name: t.exposeString("name"),
    lastDay: t.expose("lastDay", { type: "Day", nullable: true }),
    openLines: t.exposeInt("openLines"),
  }),
})

const BankPart = builder
  .objectRef<matching.BankOverview["onlyBank"]>("BankPart")
  .implement({
    fields: (t) => ({
      count: t.exposeInt("count"),
      amount: t.expose("amount", { type: "Paise" }),
    }),
  })

const BankOverview = builder.objectRef<matching.BankOverview>("BankOverview").implement({
  fields: (t) => ({
    day: t.expose("day", { type: "Day" }),
    firstDay: t.expose("firstDay", { type: "Day" }),
    atBank: t.expose("atBank", { type: "Paise" }),
    inBooks: t.expose("inBooks", { type: "Paise" }),
    onlyBank: t.expose("onlyBank", { type: BankPart }),
    onlyBooks: t.expose("onlyBooks", { type: BankPart }),
    before: t.expose("before", { type: "Paise" }),
  }),
})

const BankLine = builder.objectRef<matching.BankLineRow>("BankLine").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    date: t.expose("date", { type: "Day" }),
    description: t.exposeString("description"),
    reference: t.exposeString("reference"),
    amount: t.expose("amount", { type: "Paise" }),
    waitingJournalId: t.exposeID("waitingJournalId", { nullable: true }),
  }),
})
const BankLinePage = definePage("BankLinePage", BankLine)
const BankLineSort = defineSort("BankLine", ["date", "amount"])

const BookEntry = builder.objectRef<matching.BookEntryRow>("BookEntry").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    entryId: t.exposeID("entryId"),
    lineNumber: t.exposeInt("lineNumber"),
    date: t.expose("date", { type: "Day" }),
    number: t.exposeString("number"),
    memo: t.exposeString("memo"),
    branch: t.exposeString("branch"),
    reference: t.exposeString("reference"),
    amount: t.expose("amount", { type: "Paise" }),
    link: t.exposeString("link", { nullable: true }),
  }),
})
const BookEntryList = builder
  .objectRef<{ rows: matching.BookEntryRow[]; total: number }>("BookEntryList")
  .implement({
    fields: (t) => ({
      rows: t.expose("rows", { type: [BookEntry] }),
      total: t.exposeInt("total"),
    }),
  })

const SuggestionReasonEnum = builder.enumType("SuggestionReason", {
  values: SUGGESTION_REASONS,
})
const BankSuggestion = builder
  .objectRef<matching.SuggestionRow>("BankSuggestion")
  .implement({
    fields: (t) => ({
      reason: t.expose("reason", { type: SuggestionReasonEnum }),
      lines: t.expose("lines", { type: [BankLine] }),
      entries: t.expose("entries", { type: [BookEntry] }),
    }),
  })
const BankSuggestionList = builder
  .objectRef<{ rows: matching.SuggestionRow[]; total: number }>("BankSuggestionList")
  .implement({
    fields: (t) => ({
      rows: t.expose("rows", { type: [BankSuggestion] }),
      total: t.exposeInt("total"),
    }),
  })

const BankMatch = builder.objectRef<matching.MatchRow>("BankMatch").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    completeOn: t.expose("completeOn", { type: "Day" }),
    matchedBy: t.exposeString("matchedBy"),
    matchedAt: t.expose("matchedAt", { type: "DateTime" }),
    lines: t.expose("lines", { type: [BankLine] }),
    entries: t.expose("entries", { type: [BookEntry] }),
  }),
})
const BankMatchPage = definePage("BankMatchPage", BankMatch)
const BankMatchSort = defineSort("BankMatch", ["date"])

const BankStatement = builder
  .objectRef<statements.LoadedStatement>("BankStatement")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      fileName: t.exposeString("fileName"),
      from: t.expose("from", { type: "Day" }),
      to: t.expose("to", { type: "Day" }),
      lines: t.exposeInt("lines"),
      matched: t.exposeInt("matched"),
      closing: t.expose("closing", { type: "Paise" }),
      loadedBy: t.exposeString("loadedBy"),
      loadedAt: t.expose("loadedAt", { type: "DateTime" }),
    }),
  })

const LoadedLines = builder
  .objectRef<{ statementId: string | null; added: number }>("LoadedLines")
  .implement({
    fields: (t) => ({
      statementId: t.exposeID("statementId", { nullable: true }),
      added: t.exposeInt("added"),
    }),
  })

const BankLineInput = builder.inputType("BankLineInput", {
  fields: (t) => ({
    date: t.field({ type: "Day", required: true }),
    description: t.string({ required: true }),
    reference: t.string({ required: true }),
    amount: t.field({ type: "Paise", required: true }),
    balance: t.field({ type: "Paise", required: true }),
  }),
})
const BookEntryInput = builder.inputType("BookEntryInput", {
  fields: (t) => ({
    entryId: t.id({ required: true }),
    lineNumber: t.int({ required: true }),
  }),
})
const BankMatchInput = builder.inputType("BankMatchInput", {
  fields: (t) => ({
    lineIds: t.idList({ required: true }),
    entries: t.field({ type: [BookEntryInput], required: true }),
  }),
})
const BankEntryInput = builder.inputType("BankEntryInput", {
  fields: (t) => ({
    branchId: t.id({ required: true }),
    accountId: t.id({ required: true }),
    date: t.field({ type: "Day", required: true }),
    memo: t.string({ required: true }),
  }),
})

const uuid = z.uuid()

builder.queryFields((t) => ({
  bankAccounts: t.field({
    type: [BankAccount],
    extensions: allow("bank.view"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, _args, context) => statements.listBankAccounts(inside(context)),
  }),
  bankOverview: t.field({
    type: BankOverview,
    description: "Empty when no statement was loaded yet.",
    nullable: true,
    extensions: allow("bank.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      accountId: t.arg.id({ required: true }),
    },
    resolve: (_, { accountId }, context) =>
      matching.compareWithBank(inside(context), check(uuid, accountId), null),
  }),
  bankSuggestions: t.field({
    type: BankSuggestionList,
    extensions: allow("bank.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      accountId: t.arg.id({ required: true }),
    },
    resolve: (_, { accountId }, context) =>
      matching.findSuggestions(inside(context), check(uuid, accountId)),
  }),
  openBankLines: t.field({
    type: BankLinePage,
    extensions: allow("bank.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      accountId: t.arg.id({ required: true }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: BankLineSort }),
    },
    resolve: (_, args, context) =>
      matching.listOpenLines(inside(context), {
        ...args,
        accountId: check(uuid, args.accountId),
      }),
  }),
  openBookEntries: t.field({
    type: BookEntryList,
    extensions: allow("bank.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      accountId: t.arg.id({ required: true }),
      first: t.arg.int(),
      search: t.arg.string(),
      fits: t.arg({ type: "Paise", description: "Entries of this amount come first." }),
      everyDay: t.arg.boolean({
        description: "Also days before and after the loaded statements.",
      }),
    },
    resolve: (_, args, context) =>
      matching.listOpenEntries(inside(context), {
        ...args,
        accountId: check(uuid, args.accountId),
      }),
  }),
  bankMatches: t.field({
    type: BankMatchPage,
    extensions: allow("bank.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      accountId: t.arg.id({ required: true }),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: BankMatchSort }),
    },
    resolve: (_, args, context) =>
      matching.listMatches(inside(context), {
        ...args,
        accountId: check(uuid, args.accountId),
      }),
  }),
  bankStatements: t.field({
    type: [BankStatement],
    extensions: allow("bank.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      accountId: t.arg.id({ required: true }),
    },
    resolve: (_, { accountId }, context) =>
      statements.listStatements(inside(context), check(uuid, accountId)),
  }),
}))

builder.mutationFields((t) => ({
  loadBankLines: t.field({
    type: LoadedLines,
    description: "Adds one part of a bank's file, oldest line first. Skips known lines.",
    extensions: allow("bank.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      accountId: t.arg.id({ required: true }),
      statementId: t.arg.id({ description: "The file that earlier parts went to." }),
      fileName: t.arg.string({ required: true }),
      lines: t.arg({ type: [BankLineInput], required: true }),
    },
    resolve: (_, { accountId, statementId, fileName, lines }, context) =>
      statements.loadLines(
        inside(context),
        check(loadLinesSchema, {
          accountId,
          statementId: statementId ?? null,
          fileName,
          lines,
        })
      ),
  }),
  removeBankStatement: t.boolean({
    extensions: allow("bank.delete"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, { id }, context) => {
      await statements.removeStatement(inside(context), check(uuid, id))
      return true
    },
  }),
  matchBankLines: t.boolean({
    extensions: allow("bank.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      accountId: t.arg.id({ required: true }),
      matches: t.arg({ type: [BankMatchInput], required: true }),
    },
    resolve: async (_, { accountId, matches }, context) => {
      await matching.matchLines(
        inside(context),
        check(uuid, accountId),
        check(z.array(bankMatchSchema).min(1).max(MATCHES_AT_ONCE), matches)
      )
      return true
    },
  }),
  undoBankMatch: t.boolean({
    extensions: allow("bank.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, { id }, context) => {
      await matching.undoMatch(inside(context), check(uuid, id))
      return true
    },
  }),
  writeBankEntry: t.boolean({
    description:
      "Writes a journal for a line the books do not have. Returns true when it needs approval.",
    extensions: allow("bank.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      accountId: t.arg.id({ required: true }),
      lineId: t.arg.id({ required: true }),
      values: t.arg({ type: BankEntryInput, required: true }),
    },
    resolve: async (_, { accountId, lineId, values }, context) => {
      const result = await matching.writeEntry(
        inside(context),
        check(uuid, accountId),
        check(uuid, lineId),
        check(bankEntrySchema, values)
      )
      return result === "approval"
    },
  }),
}))
