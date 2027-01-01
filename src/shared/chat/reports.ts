import { z } from "zod"
import { MOST_WORDS, readWord } from "./words"

export const REPORT_REASONS = ["words", "insult", "spam", "other"] as const
export type ReportReason = (typeof REPORT_REASONS)[number]
export const REPORT_REASON_TEXT: Record<ReportReason, string> = {
  words: "Bad words",
  insult: "Insult or threat",
  spam: "Not wanted here",
  other: "Something else",
}

/** For how many days the owner can stop somebody from writing. */
export const STOP_DAYS = [1, 7, 30] as const
export const stopDaysSchema = z.union(STOP_DAYS.map((days) => z.literal(days)))

export const wordRulesSchema = z.object({
  isOn: z.boolean(),
  usesStarter: z.boolean(),
  words: z
    .array(z.string().max(60))
    .max(MOST_WORDS, `The list can have ${MOST_WORDS} words at most.`)
    .transform((words) => [...new Set(words.map(readWord).filter(Boolean))].sort()),
})
