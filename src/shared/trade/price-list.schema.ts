import { z } from "zod"
import { formatRate } from "../gst"
import { MAX_AMOUNT, percentOf, type Paise } from "../money"
import { percentText } from "../typed-numbers"

export const priceListSchema = z.object({
  name: z.string().trim().min(2, "Enter a name.").max(60, "Use 60 characters at most."),
  /** In hundredths of a percent: -1000 is 10% below the normal rate. */
  change: z
    .number("Enter a percentage.")
    .int("Use two decimals at most.")
    .min(-10_000, "100% below is the most.")
    .max(10_000, "100% above is the most."),
})
export type PriceListValues = z.infer<typeof priceListSchema>

export const listRateSchema = z
  .number("Enter a rate.")
  .int()
  .min(0, "0 or more.")
  .max(MAX_AMOUNT)

/** The rate of an item for a customer with this list. Its own rate counts before the share. */
export const rateOnList = (normal: Paise, change: number, own: Paise | null): Paise =>
  own ?? Math.min(MAX_AMOUNT, percentOf(normal, 10_000 + change))

export const describeChange = (change: number) =>
  change === 0
    ? "The normal rate"
    : `${formatRate(Math.abs(change))} ${change < 0 ? "below" : "above"} the normal rate`

/** What is typed: which way, and how much. */
export const priceListFormSchema = z
  .object({
    name: priceListSchema.shape.name,
    way: z.enum(["same", "below", "above"]),
    percent: percentText,
  })
  .superRefine(({ way, percent }, context) => {
    if (way !== "same" && percent === 0)
      context.addIssue({
        code: "custom",
        path: ["percent"],
        message: "Enter a percentage.",
      })
  })
  .transform(({ name, way, percent }): PriceListValues => ({
    name,
    change: way === "same" ? 0 : way === "below" ? -percent : percent,
  }))
export type PriceListFormInput = z.input<typeof priceListFormSchema>
