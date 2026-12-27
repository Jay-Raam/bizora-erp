import { z } from "zod"

/**
 * Rates and limits set by law. They are data with a first day, so a change of the law is a new
 * record and never a change of code. Money is in paise and rates are in basis points.
 */

const money = z.number().int().min(0).max(1_000_000_000_00)
const rate = z.number().int().min(0).max(10_000)

/** Slabs begin with the lowest, and each starts above the one before. */
const rising = (slabs: { above: number }[]) =>
  slabs.every((slab, index) => index === 0 || slab.above > slabs[index - 1].above)
const RISING = "Each step has to start above the one before."

export const pfRuleSchema = z.object({
  /** Monthly wages up to which contributions are due. */
  limit: money,
  employee: rate,
  employer: rate,
  /** The part of the employer's share that goes to the pension fund. */
  pension: rate,
  insurance: rate,
  admin: rate,
})
export type PfRule = z.infer<typeof pfRuleSchema>

export const esiRuleSchema = z.object({
  limit: money,
  /** For people with a disability. */
  limitDisabled: money,
  employee: rate,
  employer: rate,
})
export type EsiRule = z.infer<typeof esiRuleSchema>

export const ptRuleSchema = z.object({
  /** Whether the pay of one month or of half a financial year decides. */
  period: z.enum(["month", "half"]),
  slabs: z
    .array(z.object({ above: money, amount: money, february: money.optional() }))
    .min(1, "Add at least one step.")
    .max(20)
    .refine(rising, RISING),
})
export type PtRule = z.infer<typeof ptRuleSchema>

const taxSlabs = z
  .array(z.object({ above: money, rate }))
  .min(1, "Add at least one step.")
  .max(15)
  .refine(rising, RISING)
export type TaxSlabs = z.infer<typeof taxSlabs>

const regimeSchema = z.object({
  slabs: taxSlabs,
  standardDeduction: money,
  /** Up to this income the rebate takes the tax away, and at most this much of it. */
  rebateUpTo: money,
  rebateMost: money,
  /** Just above that limit, the tax is never more than the income above it. */
  rebateRelief: z.boolean(),
  surcharge: taxSlabs,
})
export type TaxRegimeRule = z.infer<typeof regimeSchema>

export const taxRuleSchema = z.object({
  new: regimeSchema,
  /** With its own slabs from the age of 60 and 80. */
  old: regimeSchema.extend({ slabs60: taxSlabs, slabs80: taxSlabs }),
  cess: rate,
  /** The least rate for someone who gave no PAN. */
  withoutPan: rate,
})
export type TaxRule = z.infer<typeof taxRuleSchema>

export const RULE_KINDS = {
  pf: "Provident fund (PF)",
  esi: "State insurance (ESI)",
  pt: "Professional tax",
  tax: "Income tax on salaries",
} as const
export type RuleKind = keyof typeof RULE_KINDS

export const payRuleSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("pf"), values: pfRuleSchema }),
  z.object({ kind: z.literal("esi"), values: esiRuleSchema }),
  z.object({ kind: z.literal("pt"), values: ptRuleSchema }),
  z.object({ kind: z.literal("tax"), values: taxRuleSchema }),
])
export type PayRuleValues = z.infer<typeof payRuleSchema>

/** Everything the law says for one month, as a pay run keeps it. A kind is empty when it is off. */
export type MonthRules = {
  pf: PfRule | null
  esi: EsiRule | null
  tax: TaxRule | null
  /** By branch. A branch without professional tax is not in it. */
  pt: Record<string, PtRule>
}
