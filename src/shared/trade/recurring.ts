import { z } from "zod"
import { addDays, addMonths, type IsoDate } from "../dates"

export const EVERY = ["week", "month", "quarter", "year"] as const
export type Every = (typeof EVERY)[number]

export const EVERY_LABELS: Record<Every, string> = {
  week: "Every week",
  month: "Every month",
  quarter: "Every 3 months",
  year: "Every year",
}

/** What can repeat: what we send each month, and what we get each month, such as the rent. */
export const REPEATING = ["invoice", "bill"] as const
export type Repeating = (typeof REPEATING)[number]

/**
 * The day of the draft after `made` of them. Counted from the first day each time, so that the
 * 31st stays the last day of a short month and does not wander to the 28th for good.
 */
export function dueOn(startsOn: IsoDate, every: Every, made: number): IsoDate {
  if (every === "week") return addDays(startsOn, 7 * made)
  return addMonths(startsOn, { month: 1, quarter: 3, year: 12 }[every] * made)
}

export const recurringSchema = z
  .object({
    every: z.enum(EVERY, "Choose how often."),
    startsOn: z.iso.date("Choose a date."),
    endsOn: z.iso.date("Choose a date.").nullable(),
  })
  .refine((values) => !values.endsOn || values.endsOn >= values.startsOn, {
    path: ["endsOn"],
    message: "The last day cannot be before the first.",
  })
export type RecurringValues = z.infer<typeof recurringSchema>
