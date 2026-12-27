import { z } from "zod"
import { addDays, todayInIndia } from "../dates"
import { MAX_AMOUNT, sum, type Paise } from "../money"
import { amountText } from "../typed-numbers"

const MAX_LINES = 200

const details = {
  branchId: z.uuid("Choose a branch."),
  date: z.iso
    .date("Choose a date.")
    .refine(
      (date) => date <= addDays(todayInIndia(), 31),
      "Use a date within the next month."
    ),
  memo: z
    .string()
    .trim()
    .min(3, "Say what this journal is for.")
    .max(300, "Use 300 characters at most."),
}
const accountId = z.uuid("Choose an account.")
const note = z.string().trim().max(200, "Use 200 characters at most.")

type Amounts = { debit: Paise; credit: Paise }

/** Every line has an amount on exactly one side. */
function checkLines(lines: Amounts[], context: z.RefinementCtx) {
  lines.forEach((line, index) => {
    if (line.debit > 0 !== line.credit > 0) return
    const message =
      line.debit > 0 ? "Use debit or credit, not both." : "Enter a debit or a credit."
    context.addIssue({ code: "custom", path: ["lines", index, "debit"], message })
  })
}

/** What the API takes: exact paise. A draft may still be out of balance. */
export const journalSchema = z
  .object({
    ...details,
    lines: z
      .array(
        z.object({
          accountId,
          debit: z.number().int().min(0).max(MAX_AMOUNT),
          credit: z.number().int().min(0).max(MAX_AMOUNT),
          note,
        })
      )
      .min(2, "A journal needs at least two lines.")
      .max(MAX_LINES),
  })
  .superRefine(({ lines }, context) => checkLines(lines, context))

/** What the form holds: amounts as typed text. The result fits `journalSchema`. */
export const journalFormSchema = z
  .object({
    ...details,
    lines: z
      .array(z.object({ accountId, debit: amountText, credit: amountText, note }))
      .min(2, "A journal needs at least two lines.")
      .max(MAX_LINES, "200 lines at most."),
  })
  .superRefine(({ lines }, context) => checkLines(lines, context))

export type JournalFormInput = z.input<typeof journalFormSchema>
export type JournalValues = z.output<typeof journalSchema>

export function journalTotals(lines: Amounts[]) {
  const debit = sum(lines.map((line) => line.debit))
  const credit = sum(lines.map((line) => line.credit))
  return { debit, credit, difference: debit - credit }
}
