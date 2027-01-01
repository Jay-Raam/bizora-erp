import { z } from "zod"
import { MAX_AMOUNT } from "../money"
import { tradeDate } from "./document.schema"

/** One challan: the receipt of the bank for tax paid to the government. */
export const tdsPaymentSchema = z.object({
  month: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, "Choose a month."),
  amount: z.number("Enter an amount.").int().min(1, "Enter an amount.").max(MAX_AMOUNT),
  date: tradeDate,
  branchId: z.uuid("Choose a branch."),
  accountId: z.uuid("Choose an account."),
  bsrCode: z
    .string()
    .trim()
    .regex(/^\d{7}$/, "The BSR code has 7 digits."),
  challan: z
    .string()
    .trim()
    .regex(/^\d{1,5}$/, "The challan number has up to 5 digits."),
})
export type TdsPaymentValues = z.infer<typeof tdsPaymentSchema>
