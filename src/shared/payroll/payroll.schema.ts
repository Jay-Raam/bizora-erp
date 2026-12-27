import { z } from "zod"
import { MAX_AMOUNT } from "../money"
import { amountText } from "../typed-numbers"
import { ALL_EXTRA_KINDS } from "./extras"

const day = z.iso.date("Choose a date.")
const text = (most: number) =>
  z.string().trim().max(most, `Use ${most} characters at most.`)
const amount = z.number().int().min(0).max(MAX_AMOUNT)
const positive = amount.min(1, "Enter an amount.")
export const monthSchema = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, "Choose a month.")

// ---------- Salary ----------

export const salarySchema = z.object({
  startsOn: day,
  lines: z
    .array(z.object({ componentId: z.uuid(), amount }))
    .max(30)
    .transform((lines) => lines.filter((line) => line.amount > 0))
    .refine((lines) => lines.length > 0, "Enter at least one amount.")
    .refine(
      (lines) => new Set(lines.map((line) => line.componentId)).size === lines.length,
      "Each part of the salary can be there once."
    ),
  reason: text(300).min(3, "Say why, in a few words."),
})
export type SalaryValues = z.output<typeof salarySchema>
export const salaryFormSchema = z
  .object({
    startsOn: z.string(),
    lines: z.array(z.object({ componentId: z.string(), amount: amountText })),
    reason: z.string(),
  })
  .pipe(salarySchema)
export type SalaryInput = z.input<typeof salaryFormSchema>

export const componentSchema = z.object({
  name: text(60).min(2, "Enter a name."),
  isWage: z.boolean(),
})
export type ComponentValues = z.infer<typeof componentSchema>

// ---------- What payroll has to know about a person ----------

/** Numbers that are already saved are not shown again, so empty means "leave it as it is". */
const kept = <Schema extends z.ZodType<string>>(schema: Schema) =>
  z.union([z.literal("").transform(() => null), z.null(), schema])

export const profileSchema = z.object({
  pan: kept(
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{5}\d{4}[A-Z]$/, "A PAN looks like ABCDE1234F.")
  ),
  accountNumber: kept(
    z
      .string()
      .trim()
      .regex(/^\d{8,18}$/, "An account number has 8 to 18 digits.")
  ),
  ifsc: z.union([
    z.literal(""),
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "An IFSC looks like HDFC0001234."),
  ]),
  uan: z.union([
    z.literal(""),
    z
      .string()
      .trim()
      .regex(/^\d{12}$/, "A UAN has 12 digits."),
  ]),
  esiNumber: z.union([
    z.literal(""),
    z
      .string()
      .trim()
      .regex(/^\d{10}$/, "An ESI number has 10 digits."),
  ]),
  pf: z.boolean(),
  /** PF on the whole wages, and not only up to the limit. */
  pfOnAll: z.boolean(),
  pension: z.boolean(),
  esi: z.boolean(),
  professionalTax: z.boolean(),
  disabled: z.boolean(),
})
export type ProfileValues = z.output<typeof profileSchema>
export type ProfileInput = z.input<typeof profileSchema>

export const TAX_REGIMES = { new: "New tax rules", old: "Old tax rules" } as const
export type TaxRegime = keyof typeof TAX_REGIMES

/** For one financial year. */
export const declarationSchema = z.object({
  regime: z.enum(["new", "old"]),
  /** Only for the old rules: everything HR has checked, such as rent, savings and insurance. */
  deductions: amount,
  /** Taxable pay of this year from before this app, or from another employer. */
  earlierIncome: amount,
  earlierTax: amount,
})
export type DeclarationValues = z.infer<typeof declarationSchema>
export const declarationFormSchema = z
  .object({
    regime: z.enum(["new", "old"]),
    deductions: amountText,
    earlierIncome: amountText,
    earlierTax: amountText,
  })
  .pipe(declarationSchema)
export type DeclarationInput = z.input<typeof declarationFormSchema>

// ---------- One month, loans and payment ----------

export const extraSchema = z.object({
  employeeId: z.uuid("Choose an employee."),
  month: monthSchema,
  kind: z.enum(ALL_EXTRA_KINDS),
  label: text(80),
  amount: positive,
})
export type ExtraValues = z.output<typeof extraSchema>

export const loanSchema = z
  .object({
    employeeId: z.uuid("Choose an employee."),
    givenOn: day,
    amount: positive,
    monthly: positive,
    accountId: z.uuid("Choose the account the money came from."),
    note: text(200),
  })
  .refine((loan) => loan.monthly <= loan.amount, {
    path: ["monthly"],
    message: "This is more than the whole loan.",
  })
export type LoanValues = z.output<typeof loanSchema>

export const paySettingsSchema = z.object({
  pfOn: z.boolean(),
  pfCode: text(30),
  esiOn: z.boolean(),
  esiCode: text(30),
  taxOn: z.boolean(),
  tan: z.union([
    z.literal(""),
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{4}\d{5}[A-Z]$/, "A TAN looks like CHEA12345B."),
  ]),
  /** Nothing, the normal rate or double. */
  overtimePercent: z.union([z.literal(0), z.literal(100), z.literal(200)]),
  /** Which professional tax each branch has. A branch that is not here has none. */
  taxPlaces: z
    .array(z.object({ branchId: z.uuid(), place: text(80).min(1) }))
    .max(500)
    .refine(
      (places) => new Set(places.map((entry) => entry.branchId)).size === places.length
    ),
})
export type PaySettingsValues = z.output<typeof paySettingsSchema>

export const paymentSchema = z.object({
  payslipIds: z.array(z.uuid()).min(1, "Choose at least one person.").max(5000),
  date: day,
  accountId: z.uuid("Choose a bank or cash account."),
})
export type SalaryPaymentValues = z.output<typeof paymentSchema>
