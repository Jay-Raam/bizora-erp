import { percentOf, type Paise } from "@/shared/money"
import type { EsiRule, PfRule, PtRule } from "@/shared/payroll/rules.schema"
import { toRupee, toRupeeUp } from "./rounding"

/** PF, ESI and professional tax. No database here, so an accountant can check it line by line. */

/** The pension fund takes no contributions from this age on. */
const PENSION_UNTIL_AGE = 58

/**
 * "Wages" as in the labour codes: the basic parts of the salary. When the other parts are more
 * than half of everything, the excess counts as wages too.
 */
export function countWages(wageParts: Paise, otherParts: Paise): Paise {
  const half = Math.floor((wageParts + otherParts) / 2)
  return wageParts + Math.max(0, otherParts - half)
}

export type PfShares = {
  pfWages: Paise
  pensionWages: Paise
  pfEmployee: Paise
  pfEmployer: Paise
  pension: Paise
  insurance: Paise
  pfAdmin: Paise
}
export const NO_PF: PfShares = {
  pfWages: 0,
  pensionWages: 0,
  pfEmployee: 0,
  pfEmployer: 0,
  pension: 0,
  insurance: 0,
  pfAdmin: 0,
}

export function pfShares(
  rule: PfRule,
  wages: Paise,
  person: { pfOnAll: boolean; pension: boolean; age: number | null }
): PfShares {
  const upToLimit = Math.min(toRupee(wages), rule.limit)
  const pfWages = person.pfOnAll ? toRupee(wages) : upToLimit
  const isMember = person.pension && (person.age ?? 0) < PENSION_UNTIL_AGE
  const pensionWages = isMember ? upToLimit : 0
  const pension = toRupee(percentOf(pensionWages, rule.pension))
  return {
    pfWages,
    pensionWages,
    pfEmployee: toRupee(percentOf(pfWages, rule.employee)),
    // The employer's share is one amount, and the pension comes out of it.
    pfEmployer: toRupee(percentOf(pfWages, rule.employer)) - pension,
    pension,
    insurance: toRupee(percentOf(upToLimit, rule.insurance)),
    pfAdmin: toRupee(percentOf(pfWages, rule.admin)),
  }
}

export type EsiShares = { esiWages: Paise; esiEmployee: Paise; esiEmployer: Paise }
export const NO_ESI: EsiShares = { esiWages: 0, esiEmployee: 0, esiEmployer: 0 }

/**
 * Someone is covered while the wages of a full month are within the limit. Who was covered
 * earlier in the same half-year stays covered until it ends, also after a raise.
 */
export function esiShares(
  rule: EsiRule,
  wages: Paise,
  person: { fullWages: Paise; disabled: boolean; coveredBefore: boolean }
): EsiShares {
  const limit = person.disabled ? rule.limitDisabled : rule.limit
  if (!person.coveredBefore && person.fullWages > limit) return NO_ESI
  const esiWages = toRupee(wages)
  return {
    esiWages,
    esiEmployee: toRupeeUp(percentOf(esiWages, rule.employee)),
    esiEmployer: toRupeeUp(percentOf(esiWages, rule.employer)),
  }
}

export type PtFacts = {
  /** "02" is February, when some states take a little more. */
  monthNumber: number
  gross: Paise
  /** Earlier pay in the same half of the financial year, and how many months that was. */
  grossBefore: Paise
  monthsBefore: number
  /** Months of this half-year in which the person worked here, with this one. */
  monthsWorked: number
  isLastMonth: boolean
}

/** States that ask for half a year at once get it from the pay of its last month. */
export function professionalTax(rule: PtRule, facts: PtFacts): Paise {
  const slabOf = (gross: Paise) => rule.slabs.findLast((slab) => gross > slab.above)
  if (rule.period === "month") {
    const slab = slabOf(facts.gross)
    if (!slab) return 0
    return facts.monthNumber === 2 ? (slab.february ?? slab.amount) : slab.amount
  }
  const endsHalf = facts.monthNumber === 3 || facts.monthNumber === 9
  if (!endsHalf && !facts.isLastMonth) return 0
  // Months from before this app are counted like the ones it knows.
  const known = facts.monthsBefore + 1
  const halfYear = Math.round(
    ((facts.grossBefore + facts.gross) * Math.max(known, facts.monthsWorked)) / known
  )
  return slabOf(halfYear)?.amount ?? 0
}
