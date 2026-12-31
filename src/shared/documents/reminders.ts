import { z } from "zod"

/** When a customer can be reminded by itself, in days after the last day to pay. */
export const REMINDER_DAYS = [-3, 0, 7, 15, 30] as const

export const describeReminderDay = (day: number): string =>
  day === 0
    ? "On the last day to pay"
    : day < 0
      ? `${-day} days before it`
      : `${day} days after it`

export const reminderSettingsSchema = z
  .object({
    active: z.boolean(),
    days: z
      .array(
        z.number().refine((day) => (REMINDER_DAYS as readonly number[]).includes(day))
      )
      .max(REMINDER_DAYS.length),
    message: z.string().trim().max(500, "Use 500 characters at most."),
  })
  .refine((settings) => !settings.active || settings.days.length > 0, {
    path: ["days"],
    message: "Choose at least one day.",
  })
export type ReminderSettings = z.infer<typeof reminderSettingsSchema>

export const FIRST_REMINDER_SETTINGS: ReminderSettings = {
  active: false,
  days: [0, 7],
  message: "",
}

export const MOST_DOCUMENT_FILES = 10
export const commentSchema = z
  .string()
  .trim()
  .min(1, "Write something first.")
  .max(1000, "Use 1000 characters at most.")
