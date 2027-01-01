import "server-only"
import { z } from "zod"
import { accountDetailsSchema, accountSchema } from "@/shared/accounting/account.schema"
import { ACCOUNT_TYPES, CASH_FLOWS } from "../../db/schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as balances from "../ledger/balances.service"
import * as service from "./accounts.service"

const AccountTypeEnum = builder.enumType("AccountType", { values: ACCOUNT_TYPES })

const CashFlowEnum = builder.enumType("CashFlow", { values: CASH_FLOWS })

const Account = builder.objectRef<balances.AccountBalance>("Account").implement({
  fields: (t) => ({
    id: t.exposeID("id"),
    code: t.exposeString("code"),
    name: t.exposeString("name"),
    type: t.expose("type", { type: AccountTypeEnum }),
    description: t.exposeString("description"),
    usedByApp: t.boolean({ resolve: (account) => account.systemKey !== null }),
    holdsMoney: t.exposeBoolean("holdsMoney"),
    cashFlow: t.expose("cashFlow", { type: CashFlowEnum }),
    closed: t.exposeBoolean("closed"),
    net: t.expose("net", { type: "Paise", description: "Debits minus credits." }),
  }),
})

const AccountPurpose = builder.enumType("AccountPurpose", {
  values: ["money", "costs", "stock", "assets"] as const,
})
const AccountChoice = builder
  .objectRef<{ id: string; name: string }>("AccountChoice")
  .implement({
    fields: (t) => ({ id: t.exposeID("id"), name: t.exposeString("name") }),
  })

type TrialBalanceShape = Awaited<ReturnType<typeof balances.trialBalance>>

const TrialBalanceRow = builder
  .objectRef<TrialBalanceShape["rows"][number]>("TrialBalanceRow")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      code: t.exposeString("code"),
      name: t.exposeString("name"),
      type: t.expose("type", { type: AccountTypeEnum }),
      debit: t.expose("debit", { type: "Paise" }),
      credit: t.expose("credit", { type: "Paise" }),
    }),
  })

const TrialBalance = builder.objectRef<TrialBalanceShape>("TrialBalance").implement({
  fields: (t) => ({
    rows: t.expose("rows", { type: [TrialBalanceRow] }),
    debit: t.expose("debit", { type: "Paise" }),
    credit: t.expose("credit", { type: "Paise" }),
  }),
})

type StatementShape = Awaited<ReturnType<typeof balances.accountStatement>>

const StatementRow = builder
  .objectRef<StatementShape["rows"][number]>("StatementRow")
  .implement({
    fields: (t) => ({
      id: t.exposeID("id"),
      date: t.expose("date", { type: "Day" }),
      number: t.exposeString("number"),
      memo: t.exposeString("memo"),
      note: t.exposeString("note"),
      branch: t.exposeString("branch"),
      journalId: t.exposeID("journalId", { nullable: true }),
      debit: t.expose("debit", { type: "Paise" }),
      credit: t.expose("credit", { type: "Paise" }),
      balance: t.expose("balance", {
        type: "Paise",
        description: "Debits minus credits.",
      }),
    }),
  })

const Statement = builder.objectRef<StatementShape>("Statement").implement({
  fields: (t) => ({
    account: t.expose("account", { type: Account }),
    opening: t.expose("opening", { type: "Paise" }),
    closing: t.expose("closing", { type: "Paise" }),
    rows: t.expose("rows", { type: [StatementRow] }),
    nextCursor: t.exposeString("nextCursor", { nullable: true }),
  }),
})

builder.queryFields((t) => ({
  accounts: t.field({
    type: [Account],
    extensions: allow(["account.view", "journal.add", "journal.edit"]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      on: t.arg({ type: "Day", required: true }),
    },
    resolve: (_, { on }, context) => balances.listBalances(inside(context), on),
  }),
  accountChoices: t.field({
    type: [AccountChoice],
    description: "The accounts to choose from in a form, without their balances.",
    extensions: allow([
      "receipt.add",
      "bill.add",
      "bill.edit",
      "purchaseOrder.add",
      "purchaseOrder.edit",
      "payment.add",
      "expense.add",
      "expense.edit",
      "payment.approve",
      "adjustment.add",
      "salary.edit",
      "payroll.edit",
      "asset.add",
      "asset.edit",
    ]),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      purpose: t.arg({ type: AccountPurpose, required: true }),
    },
    resolve: (_, { purpose }, context) =>
      service.listAccountChoices(inside(context), purpose),
  }),
  trialBalance: t.field({
    type: TrialBalance,
    extensions: allow("trialBalance.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      on: t.arg({ type: "Day", required: true }),
    },
    resolve: (_, { on }, context) => balances.trialBalance(inside(context), on),
  }),
  accountStatement: t.field({
    type: Statement,
    extensions: allow("account.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      accountId: t.arg.id({ required: true }),
      from: t.arg({ type: "Day", required: true }),
      to: t.arg({ type: "Day", required: true }),
      after: t.arg.string(),
    },
    resolve: (_, args, context) =>
      balances.accountStatement(inside(context), {
        ...args,
        accountId: check(z.uuid(), args.accountId),
      }),
  }),
}))

builder.mutationFields((t) => ({
  addAccount: t.id({
    extensions: allow("account.add"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      code: t.arg.string({ required: true }),
      name: t.arg.string({ required: true }),
      type: t.arg({ type: AccountTypeEnum, required: true }),
      description: t.arg.string({ required: true }),
      holdsMoney: t.arg.boolean({ required: true, defaultValue: false }),
      cashFlow: t.arg({ type: CashFlowEnum, required: true, defaultValue: "operating" }),
    },
    resolve: (_, args, context) =>
      service.addAccount(inside(context), check(accountSchema, args)),
  }),
  updateAccount: t.boolean({
    extensions: allow("account.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      name: t.arg.string({ required: true }),
      description: t.arg.string({ required: true }),
      cashFlow: t.arg({ type: CashFlowEnum, required: true, defaultValue: "operating" }),
    },
    resolve: async (_, { id, name, description, cashFlow }, context) => {
      const values = check(accountDetailsSchema, {
        name,
        description,
        cashFlow,
      })
      await service.updateAccount(inside(context), check(z.uuid(), id), values)
      return true
    },
  }),
  setAccountClosed: t.boolean({
    extensions: allow("account.delete"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      id: t.arg.id({ required: true }),
      closed: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { id, closed }, context) => {
      await service.setAccountClosed(inside(context), check(z.uuid(), id), closed)
      return true
    },
  }),
}))
