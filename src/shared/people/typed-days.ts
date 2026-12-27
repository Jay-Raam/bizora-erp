import { z } from "zod"

const read = (parse: (text: string) => number | null, message: string) =>
  z.string().transform((text, context) => {
    const value = text.trim() === "" ? 0 : parse(text)
    if (value !== null) return value
    context.addIssue({ code: "custom", message })
    return z.NEVER
  })

/** "12.5" days are 25 half days. */
export function parseDays(text: string): number | null {
  const match = /^(\d{1,3})(\.[05])?$/.exec(text.trim())
  return match ? Number(match[1]) * 2 + (match[2] === ".5" ? 1 : 0) : null
}
export const optionalDays = read(parseDays, "Use whole or half days, such as 12.5.")

export const wholeNumberText = read(
  (text) => (/^\d{1,4}$/.test(text.trim()) ? Number(text) : null),
  "Use a whole number."
)
