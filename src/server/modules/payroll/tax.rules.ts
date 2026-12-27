import { percentOf, type Paise } from "@/shared/money"
import type { TaxRegimeRule, TaxRule, TaxSlabs } from "@/shared/payroll/rules.schema"
import type { TaxRegime } from "@/shared/payroll/payroll.schema"
import { toRupee } from "./rounding"

/** Income tax on salaries. No database here, so an accountant can check it line by line. */

/** Each part of the income is taxed at the rate of its own slab. */
export function slabTax(income: Paise, slabs: TaxSlabs): Paise {
  return slabs.reduce((tax, slab, index) => {
    const top = Math.min(income, slabs[index + 1]?.above ?? Infinity)
    return top > slab.above ? tax + percentOf(top - slab.above, slab.rate) : tax
  }, 0)
}

/** The tax of a whole year on an income after all deductions, with surcharge and cess. */
export function yearTax(
  income: Paise,
  regime: TaxRegimeRule,
  cess: number,
  slabs: TaxSlabs = regime.slabs
): Paise {
  let tax = slabTax(income, slabs)
  if (income <= regime.rebateUpTo) tax = Math.max(0, tax - regime.rebateMost)
  // One rupee more of income must not cost more than a rupee of tax.
  else if (regime.rebateRelief) tax = Math.min(tax, income - regime.rebateUpTo)
  tax = withSurcharge(income, tax, regime, slabs)
  return toRupee(tax + percentOf(tax, cess))
}

function withSurcharge(
  income: Paise,
  tax: Paise,
  { surcharge }: TaxRegimeRule,
  slabs: TaxSlabs
): Paise {
  const step = surcharge.findLastIndex((entry) => income > entry.above)
  if (step < 0) return tax
  const { above, rate } = surcharge[step]
  // Just above a limit, the tax grows by no more than the income does.
  const atLimit = slabTax(above, slabs)
  const most =
    atLimit + percentOf(atLimit, surcharge[step - 1]?.rate ?? 0) + (income - above)
  return Math.min(tax + percentOf(tax, rate), most)
}

export type TaxFacts = {
  regime: TaxRegime
  hasPan: boolean
  /** Full years at the end of the financial year. */
  age: number | null
  /** Checked deductions of the old rules, for the whole year. */
  deductions: Paise
  /** Professional tax of the year so far, which only the old rules take off. */
  professionalTax: Paise
  /** Taxable pay before this month, from here and from before. */
  paidIncome: Paise
  paidTax: Paise
  thisMonth: Paise
  /** What the rest of the year will bring at the present salary. */
  expected: Paise
  /** Months until March in which this person is paid, with this one. */
  monthsLeft: number
}

/**
 * The tax to take off this month: the tax of the whole year, less what was taken off before,
 * spread evenly over the months that are left.
 */
export function monthTax(rule: TaxRule, facts: TaxFacts): Paise {
  const regime = rule[facts.regime]
  const isOld = facts.regime === "old"
  const total = facts.paidIncome + facts.thisMonth + facts.expected
  const income = Math.max(
    0,
    total -
      regime.standardDeduction -
      (isOld ? facts.deductions + facts.professionalTax : 0)
  )
  const slabs =
    !isOld || facts.age === null || facts.age < 60
      ? regime.slabs
      : facts.age < 80
        ? rule.old.slabs60
        : rule.old.slabs80
  const tax = yearTax(income, regime, rule.cess, slabs)
  // Without a PAN the law asks for a higher rate, but only from people who owe tax at all.
  const due =
    facts.hasPan || tax === 0 ? tax : Math.max(tax, percentOf(income, rule.withoutPan))
  return Math.max(0, toRupee((due - facts.paidTax) / facts.monthsLeft))
}
