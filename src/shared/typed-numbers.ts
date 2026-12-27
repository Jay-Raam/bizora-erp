import { z } from "zod"
import { parseQuantity, parseRupees } from "./money"

/** Text boxes hold what a person typed. These read it as the exact whole numbers the API takes. */
const read = (parse: (text: string) => number | null, message: string, blank?: number) =>
  z.string().transform((text, context) => {
    const value = text.trim() === "" && blank !== undefined ? blank : parse(text)
    if (value !== null) return value
    context.addIssue({ code: "custom", message })
    return z.NEVER
  })

/** Rupees. Empty counts as nothing. */
export const amountText = read(parseRupees, "Use a number, such as 1500.50.", 0)

export const quantityText = read(parseQuantity, "Use a number, such as 12.5.")
export const optionalQuantityText = read(parseQuantity, "Use a number, such as 12.5.", 0)

/** "12.5" is 1250 hundredths of a percent. */
export function parsePercent(text: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim())
  if (!match) return null
  const value = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"))
  return value <= 10_000 ? value : null
}
export const percentText = read(parsePercent, "Use 0 to 100.", 0)
