import { z } from "zod"
import { MAX_AMOUNT } from "../money"
import { tradeDate } from "./document.schema"

/**
 * What closes an invoice although no money came: tax that the customer paid to the government
 * in our name, or money that will never come.
 */
export const DEDUCTIONS = ["tds", "badDebt"] as const
export type DeductionKind = (typeof DEDUCTIONS)[number]
export const DEDUCTION_LABELS: Record<DeductionKind, string> = {
  tds: "TDS held back",
  badDebt: "Written off",
}

export const deductionSchema = z
  .object({
    kind: z.enum(DEDUCTIONS),
    date: tradeDate,
    amount: z.number("Enter an amount.").int().min(1, "Enter an amount.").max(MAX_AMOUNT),
    /** Why, for a bad debt. */
    note: z.string().trim().max(300, "Use 300 characters at most."),
  })
  .refine(({ kind, note }) => kind !== "badDebt" || note.length >= 3, {
    path: ["note"],
    message: "Say why.",
  })
export type DeductionValues = z.infer<typeof deductionSchema>

/** Common rates in hundredths of a percent, on the amount before GST. */
export const TDS_RATES = [10, 100, 200, 1_000]
