import "server-only"
import SchemaBuilder from "@pothos/core"
import { z } from "zod"
import type { Cell } from "@/shared/reports/report"
import { AppError } from "../errors"
import type { ApiContext } from "./context"

export const builder = new SchemaBuilder<{
  Context: ApiContext
  DefaultFieldNullability: false
  Scalars: {
    Paise: { Input: number; Output: number }
    Quantity: { Input: number; Output: number }
    /** One value of a report. The type of its column says what it means. */
    Cell: { Input: Cell; Output: Cell }
    Day: { Input: string; Output: string }
    /** Checked by approvalRuleSchema, the same as in the form. */
    RuleDocument: { Input: unknown; Output: unknown }
    /** Checked by profileSchema, the same as in the form. */
    ProfileDocument: { Input: unknown; Output: unknown }
    /** Rates set by law, checked by payRuleSchema. */
    PayRuleDocument: { Input: unknown; Output: unknown }

    DateTime: { Input: Date; Output: Date }
    ID: { Input: string; Output: string }
  }
}>({ defaultFieldNullability: false })

builder.scalarType("DateTime", {
  serialize: (value) => (value instanceof Date ? value : new Date(value)).toISOString(),
  parseValue: (value) => {
    const date = new Date(String(value))
    if (Number.isNaN(date.getTime())) throw new AppError("INVALID", "That is not a date.")
    return date
  },
})

const readWholeNumber = (value: unknown, message: string) => {
  if (typeof value !== "number" || !Number.isSafeInteger(value))
    throw new AppError("INVALID", message)
  return value
}
const writeWholeNumber = (value: number) => {
  if (!Number.isSafeInteger(value)) throw new Error("An amount is not a whole number")
  return value
}

builder.scalarType("Paise", {
  description: "Money as a whole number of paise. GraphQL's own Int stops at ₹2 crore.",
  serialize: writeWholeNumber,
  parseValue: (value) => readWholeNumber(value, "That is not an amount."),
})

builder.scalarType("Quantity", {
  description: "A quantity in whole thousandths, so 12.375 metres is 12375.",
  serialize: writeWholeNumber,
  parseValue: (value) => readWholeNumber(value, "That is not a quantity."),
})

builder.scalarType("Cell", {
  description: "Text, a whole number or nothing, in a report. Only for reading.",
  serialize: (value) => (typeof value === "number" ? writeWholeNumber(value) : value),
  parseValue: () => {
    throw new AppError("INVALID", "Reports cannot be written.")
  },
})

const daySchema = z.iso.date()

builder.scalarType("Day", {
  description: 'A calendar day with no time, such as "2026-12-23".',
  serialize: (value) => value,
  parseValue: (value) => {
    const result = daySchema.safeParse(value)
    if (!result.success) throw new AppError("INVALID", "That is not a date.")
    return result.data
  },
})

builder.queryType()
builder.mutationType()

/** Where the person is working. Leave the branch out for all of their branches. */
export const PlaceInput = builder.inputType("PlaceInput", {
  fields: (t) => ({
    organisation: t.string({ required: true }),
    branch: t.string(),
  }),
})

/** Checks what the person typed, and says which field is wrong. */
export function check<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown
): z.output<Schema> {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const [issue] = result.error.issues
  throw new AppError("INVALID", issue.message, issue.path.join(".") || undefined)
}

/** Also part of signing up, in the auth module. */
export const CompanyInput = builder.inputType("CompanyInput", {
  fields: (t) => ({
    name: t.string({ required: true }),
    line1: t.string({ required: true }),
    city: t.string({ required: true }),
    stateCode: t.string({ required: true }),
    pin: t.string({ required: true }),
    gstin: t.string({ required: true }),
    size: t.string({ required: true }),
    profit: t.field({ type: "Paise" }),
  }),
})
