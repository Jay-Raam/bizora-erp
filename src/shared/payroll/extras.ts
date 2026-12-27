/**
 * Pay or deductions of one month only. `wages` counts for PF and ESI like the basic salary, and
 * `taxed` counts as income. What is not `paid` is taken off.
 */
export const EXTRA_KINDS = {
  bonus: { label: "Bonus", paid: true, wages: false, taxed: true },
  arrears: { label: "Arrears", paid: true, wages: true, taxed: true },
  encashment: { label: "Unused leave paid out", paid: true, wages: false, taxed: true },
  gratuity: { label: "Gratuity", paid: true, wages: false, taxed: false },
  other: { label: "Other pay", paid: true, wages: false, taxed: true },
  expenses: { label: "Expenses paid back", paid: true, wages: false, taxed: false },
  deduction: { label: "Deduction", paid: false, wages: false, taxed: false },
} as const satisfies Record<
  string,
  { label: string; paid: boolean; wages: boolean; taxed: boolean }
>
export type ExtraKind = keyof typeof EXTRA_KINDS
export const ALL_EXTRA_KINDS = Object.keys(EXTRA_KINDS) as ExtraKind[]
