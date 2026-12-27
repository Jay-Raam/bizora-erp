import "server-only"
import { z } from "zod"
import {
  claimSchema,
  EXPENSE_STATUSES,
  expenseSchema,
  paymentOfClaimSchema,
} from "@/shared/trade/expense.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import { definePage, defineSort } from "../../graphql/lists"
import * as service from "./expenses.service"

const Status = builder.enumType("ExpenseStatus", { values: EXPENSE_STATUSES })
const View = builder.enumType("ExpenseView", { values: service.EXPENSE_VIEWS })

type Row = Awaited<ReturnType<typeof service.listExpenses>>["rows"][number]

const ExpenseRow = builder.objectRef<Row>("Expense").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    date: t.expose("date", { type: "Day" }),
    description: t.exposeString("description"),
    payee: t.exposeString("payee"),
    category: t.exposeString("category"),
    amount: t.expose("amount", { type: "Paise" }),
    status: t.expose("status", { type: Status }),
    branch: t.exposeString("branch"),
    isClaim: t.exposeBoolean("isClaim"),
    paidFrom: t.exposeString("paidFrom", { nullable: true }),
    paidOn: t.expose("paidOn", { type: "Day", nullable: true }),
    hasBill: t.exposeBoolean("hasBill"),
  }),
})
const ExpensePage = definePage("ExpensePage", ExpenseRow)
const Sort = defineSort("Expense", ["date", "amount"])

const Category = builder
  .objectRef<{ id: string; name: string }>("ExpenseCategory")
  .implement({
    fields: (t) => ({ id: t.exposeID("id"), name: t.exposeString("name") }),
  })

const Result = builder
  .objectRef<Awaited<ReturnType<typeof service.recordExpense>>>("ExpenseResult")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      status: t.expose("status", { type: Status }),
    }),
  })

const ExpenseInput = builder.inputType("ExpenseInput", {
  fields: (t) => ({
    branchId: t.id({ required: true }),
    date: t.field({ type: "Day", required: true }),
    accountId: t.id({ required: true }),
    amount: t.field({ type: "Paise", required: true }),
    description: t.string({ required: true }),
    payee: t.string({ required: true }),
    paidFromId: t.id({ required: true }),
  }),
})
const ClaimInput = builder.inputType("ClaimInput", {
  fields: (t) => ({
    date: t.field({ type: "Day", required: true }),
    accountId: t.id({ required: true }),
    amount: t.field({ type: "Paise", required: true }),
    description: t.string({ required: true }),
  }),
})

const id = z.uuid()

builder.queryFields((t) => ({
  expenses: t.field({
    type: ExpensePage,
    extensions: allow("expense.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      view: t.arg({ type: View }),
      id: t.arg.id(),
      first: t.arg.int(),
      after: t.arg.string(),
      search: t.arg.string(),
      sort: t.arg({ type: Sort }),
    },
    resolve: (_, args, context) =>
      service.listExpenses(inside(context), {
        ...args,
        id: args.id ? check(id, args.id) : null,
      }),
  }),
  myExpenses: t.field({
    type: ExpensePage,
    description: "One's own claims.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      first: t.arg.int(),
      after: t.arg.string(),
    },
    resolve: (_, args, context) =>
      service.listExpenses(inside(context), { ...args, mine: true }),
  }),
  expenseCategories: t.field({
    type: [Category],
    description: "What money can be spent on.",
    extensions: allow("member"),
    args: { at: t.arg({ type: PlaceInput, required: true }) },
    resolve: (_, __, context) => service.listCategories(inside(context)),
  }),
}))

builder.mutationFields((t) => ({
  recordExpense: t.field({
    type: Result,
    extensions: allow("expense.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: ExpenseInput, required: true }),
    },
    resolve: (_, { values }, context) =>
      service.recordExpense(inside(context), check(expenseSchema, values)),
  }),
  claimExpense: t.field({
    type: Result,
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      values: t.arg({ type: ClaimInput, required: true }),
    },
    resolve: (_, { values }, context) =>
      service.claimExpense(inside(context), check(claimSchema, values)),
  }),
  payExpense: t.boolean({
    extensions: allow("expense.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      date: t.arg({ type: "Day", required: true }),
      paidFromId: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.payExpense(
        inside(context),
        check(id, args.id),
        check(paymentOfClaimSchema, { date: args.date, paidFromId: args.paidFromId })
      )
      return true
    },
  }),
  cancelExpense: t.boolean({
    description: "One's own waiting claim, or with the right to cancel expenses.",
    extensions: allow("member"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
    },
    resolve: async (_, args, context) => {
      await service.cancelExpense(inside(context), check(id, args.id))
      return true
    },
  }),
}))
