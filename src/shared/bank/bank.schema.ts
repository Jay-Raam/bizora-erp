import { z } from "zod"
import { addDays, todayInIndia } from "../dates"
import { MAX_AMOUNT } from "../money"

/** How many lines of a file go to the server in one request. */
export const LINES_AT_ONCE = 300
/** How many matches one request can make. */
export const MATCHES_AT_ONCE = 100

const text = (longest: number) =>
  z.string().transform((value) =>
    value
      .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
      .trim()
      .slice(0, longest)
  )

export const bankLineSchema = z.object({
  date: z.iso
    .date()
    .refine(
      (date) => date <= todayInIndia(),
      "The file has days that are still to come."
    ),
  description: text(300),
  reference: text(100),
  /** Above zero for money that came in. */
  amount: z
    .number()
    .int()
    .min(-MAX_AMOUNT)
    .max(MAX_AMOUNT)
    .refine((amount) => amount !== 0, "A line has no amount."),
  balance: z.number().int().min(-MAX_AMOUNT).max(MAX_AMOUNT),
})
export type BankLineValues = z.output<typeof bankLineSchema>

export const loadLinesSchema = z.object({
  accountId: z.uuid(),
  /** The file that earlier parts went to. */
  statementId: z.uuid().nullable(),
  fileName: text(120),
  lines: z.array(bankLineSchema).min(1).max(LINES_AT_ONCE),
})

export const bankMatchSchema = z
  .object({
    lineIds: z.array(z.uuid()).max(200, "Match 200 lines at most at once."),
    entries: z
      .array(z.object({ entryId: z.uuid(), lineNumber: z.number().int().min(1) }))
      .max(200, "Match 200 entries at most at once."),
  })
  .refine(
    ({ lineIds, entries }) => lineIds.length + entries.length >= 2,
    "Choose what belongs together."
  )
export type BankMatchValues = z.output<typeof bankMatchSchema>

/** What a person says about a bank line that the books do not have yet. */
export const bankEntrySchema = z.object({
  branchId: z.uuid("Choose a branch."),
  accountId: z.uuid("Choose an account."),
  date: z.iso
    .date("Choose a date.")
    .refine(
      (date) => date <= addDays(todayInIndia(), 31),
      "Use a date within the next month."
    ),
  memo: z
    .string()
    .trim()
    .min(3, "Say what this was for.")
    .max(300, "Use 300 characters at most."),
})
export type BankEntryValues = z.output<typeof bankEntrySchema>
