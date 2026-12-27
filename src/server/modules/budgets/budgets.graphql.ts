import "server-only"
import { z } from "zod"
import { budgetSchema } from "@/shared/accounting/budget.schema"
import { allow } from "../../graphql/access-rules"
import { builder, check, PlaceInput } from "../../graphql/builder"
import { inside } from "../../graphql/context"
import * as service from "./budgets.service"

const BudgetLine = builder
  .objectRef<Awaited<ReturnType<typeof service.listBudget>>[number]>("BudgetLine")
  .implement({
    fields: (t) => ({
      accountId: t.exposeID("accountId"),
      name: t.exposeString("name"),
      type: t.exposeString("type"),
      amount: t.expose("amount", { type: "Paise" }),
    }),
  })

const BudgetAmount = builder.inputType("BudgetAmount", {
  fields: (t) => ({
    accountId: t.id({ required: true }),
    amount: t.field({ type: "Paise", required: true }),
  }),
})

builder.queryFields((t) => ({
  budget: t.field({
    type: [BudgetLine],
    extensions: allow("budget.view"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      branchId: t.arg.id({ required: true }),
      month: t.arg.string({ required: true }),
    },
    resolve: (_, args, context) =>
      service.listBudget(
        inside(context),
        check(z.uuid(), args.branchId),
        check(budgetSchema.shape.month, args.month)
      ),
  }),
}))

builder.mutationFields((t) => ({
  saveBudget: t.boolean({
    extensions: allow("budget.edit"),
    args: {
      at: t.arg({ type: PlaceInput, required: true }),
      branchId: t.arg.id({ required: true }),
      month: t.arg.string({ required: true }),
      lines: t.arg({ type: [BudgetAmount], required: true }),
      restOfYear: t.arg.boolean({ required: true }),
    },
    resolve: async (_, { branchId, month, lines, restOfYear }, context) => {
      await service.saveBudget(
        inside(context),
        check(budgetSchema, { branchId, month, lines, restOfYear })
      )
      return true
    },
  }),
}))
