import { z } from "zod"
import { gstRatesOn } from "../gst"
import { MAX_AMOUNT } from "../money"
import { amountText, optionalQuantityText } from "../typed-numbers"
import { barcodeSchema } from "./barcode"
import { UNITS } from "./document-kinds"

const amount = z.number("Enter an amount.").int().min(0, "0 or more.").max(MAX_AMOUNT)

export const itemSchema = z
  .object({
    code: z.string().trim().min(1, "Enter a code.").max(30, "Use 30 characters at most."),
    name: z
      .string()
      .trim()
      .min(2, "Enter the name.")
      .max(120, "Use 120 characters at most."),
    kind: z.enum(["goods", "service"]),
    unit: z.enum(UNITS, "Choose a unit."),
    /** Both left out, they stay as they were. An empty unit takes the bigger one away. */
    packUnit: z.enum([...UNITS, ""]).optional(),
    packSize: z.number("Enter how many.").int().min(1, "Above 0.").nullish(),
    hsn: z
      .string()
      .trim()
      .regex(/^(\d{4}|\d{6}|\d{8})$/, "Use 4, 6 or 8 digits."),
    /** Left out, it stays as it was. */
    barcode: barcodeSchema.optional(),
    saleRate: amount,
    purchaseRate: amount,
    tracksStock: z.boolean(),
    /** Left out, it stays as it was. */
    tracksBatches: z.boolean().optional(),
    reorderLevel: z.number("Enter a quantity.").int().min(0),
    gstRate: z.number("Choose a GST rate.").int(),
    /** The day from which this GST rate is used. */
    gstFrom: z.iso.date("Choose a date."),
  })
  .superRefine((item, context) => {
    if (item.kind === "service" && item.tracksStock) {
      context.addIssue({
        code: "custom",
        path: ["tracksStock"],
        message: "Services have no stock.",
      })
    }
    const wrong = (path: string, message: string) =>
      context.addIssue({ code: "custom", path: [path], message })
    if (item.packUnit && !item.packSize) wrong("packSize", "Enter how many are in it.")
    if (item.packUnit && item.packUnit === item.unit)
      wrong("packUnit", "Choose another unit than the one it is counted in.")
    if (item.tracksBatches && !item.tracksStock) {
      context.addIssue({
        code: "custom",
        path: ["tracksBatches"],
        message: "Only items with counted stock have batches.",
      })
    }
    if (!gstRatesOn(item.gstFrom).includes(item.gstRate)) {
      context.addIssue({
        code: "custom",
        path: ["gstRate"],
        message: "This GST rate did not exist on that day.",
      })
    }
  })

export type ItemValues = z.infer<typeof itemSchema>

export const itemFormSchema = z
  .object({
    code: z.string(),
    name: z.string(),
    kind: z.enum(["goods", "service"]),
    unit: z.enum(UNITS, "Choose a unit."),
    packUnit: z.enum([...UNITS, ""]).optional(),
    packSize: optionalQuantityText
      .transform((size): number | null => size || null)
      .optional(),
    hsn: z.string(),
    barcode: z.string().optional(),
    saleRate: amountText,
    purchaseRate: amountText,
    tracksStock: z.boolean(),
    tracksBatches: z.boolean().optional(),
    reorderLevel: optionalQuantityText,
    gstRate: z.string().transform(Number),
    gstFrom: z.string(),
  })
  .pipe(itemSchema)
export type ItemFormInput = z.input<typeof itemFormSchema>
