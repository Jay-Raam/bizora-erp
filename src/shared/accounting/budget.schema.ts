import { z } from "zod"
import { MAX_AMOUNT } from "../money"

export const budgetSchema = z.object({
  branchId: z.uuid("Choose a branch."),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month."),
  lines: z
    .array(
      z.object({
        accountId: z.uuid(),
        amount: z.number().int().min(0, "0 or more.").max(MAX_AMOUNT),
      })
    )
    .max(300),
  /** Also for every later month of the same financial year. */
  restOfYear: z.boolean(),
})
export type BudgetValues = z.infer<typeof budgetSchema>
