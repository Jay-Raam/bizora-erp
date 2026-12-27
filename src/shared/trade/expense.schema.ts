import { z } from "zod"
import { addDays, todayInIndia } from "../dates"
import { MAX_AMOUNT } from "../money"
import { amountText } from "../typed-numbers"

export const EXPENSE_STATUSES = [
  "approval",
  "approved",
  "paid",
  "stopped",
  "cancelled",
] as const
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number]

const date = z.iso
  .date("Choose a date.")
  .refine((day) => day <= addDays(todayInIndia(), 1), "Money is spent by today.")
const accountId = z.uuid("Choose what it was for.")
const description = z
  .string()
  .trim()
  .min(3, "Say what it was for.")
  .max(300, "Use 300 characters at most.")
const amount = z.number("Enter an amount.").int().min(1, "Above 0.").max(MAX_AMOUNT)

/** What an employee asks to be paid back. */
export const claimSchema = z.object({ date, accountId, description, amount })
export type ClaimValues = z.infer<typeof claimSchema>

/** Money that the business spent and paid at once. */
export const expenseSchema = claimSchema.extend({
  branchId: z.uuid("Choose a branch."),
  payee: z.string().trim().max(120, "Use 120 characters at most."),
  paidFromId: z.uuid("Choose where the money came from."),
})
export type ExpenseValues = z.infer<typeof expenseSchema>

export const paymentOfClaimSchema = z.object({
  date,
  paidFromId: z.uuid("Choose where the money comes from."),
})

export const claimFormSchema = z
  .object({
    date: z.string(),
    accountId: z.string(),
    description: z.string(),
    amount: amountText,
  })
  .pipe(claimSchema)
export type ClaimFormInput = z.input<typeof claimFormSchema>

export const expenseFormSchema = z
  .object({
    date: z.string(),
    accountId: z.string(),
    description: z.string(),
    amount: amountText,
    branchId: z.string(),
    payee: z.string(),
    paidFromId: z.string(),
  })
  .pipe(expenseSchema)
export type ExpenseFormInput = z.input<typeof expenseFormSchema>
