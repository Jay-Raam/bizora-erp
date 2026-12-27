import type { Paise } from "@/shared/money"
import { EXTRA_KINDS, type ExtraKind } from "@/shared/payroll/extras"
import type { MonthRules, PtRule } from "@/shared/payroll/rules.schema"
import type { BranchShare, PayslipLine } from "../../db/schema"
import {
  countWages,
  esiShares,
  NO_ESI,
  NO_PF,
  pfShares,
  professionalTax,
  type EsiShares,
  type PfShares,
  type PtFacts,
} from "./contributions.rules"
import { toRupee } from "./rounding"
import { monthTax, type TaxFacts } from "./tax.rules"

/**
 * One payslip from plain facts. Everything a payslip says is worked out here and nowhere else,
 * and nothing here reads a database or a clock.
 */

export type SalaryPart = { id: string; name: string; isWage: boolean; amount: Paise }
export type PayDay = {
  /** What the person earned in a full month on this day, or null without a salary. */
  salary: SalaryPart[] | null
  /** Half days without pay: absent or on unpaid leave. */
  unpaid: number
  branchId: string
}

export type PayFacts = {
  /** Only the days on which the person was employed. */
  days: PayDay[]
  daysInMonth: number
  overtimeMinutes: number
  overtimePercent: number
  extras: { kind: ExtraKind; label: string; amount: Paise }[]
  loans: { id: string; left: Paise; monthly: Paise }[]
  /** Leaves this month, so everything still owed is taken back now. */
  isLeaving: boolean
  person: {
    pf: boolean
    pfOnAll: boolean
    pension: boolean
    esi: boolean
    professionalTax: boolean
    disabled: boolean
    age: number | null
    esiCoveredBefore: boolean
  }
  rules: Omit<MonthRules, "pt"> & { pt: PtRule | null }
  pt: Omit<PtFacts, "gross">
  tax: Omit<TaxFacts, "thisMonth" | "expected" | "professionalTax"> & {
    professionalTaxBefore: Paise
    /** Full months at the present salary after this one, until March or the last day. */
    monthsAfter: number
  }
}

export type Payslip = PfShares &
  EsiShares & {
    employedHalves: number
    unpaidHalves: number
    lines: PayslipLine[]
    shares: BranchShare[]
    gross: Paise
    wages: Paise
    taxable: Paise
    professionalTax: Paise
    incomeTax: Paise
    loans: Paise
    otherDeductions: Paise
    net: Paise
    cost: Paise
  }

/** Overtime is counted against 26 days of 8 hours, as wage rules usually do. */
const NORMAL_MONTH_MINUTES = 26 * 8 * 60

const add = <Entry>(entries: Entry[], amount: (entry: Entry) => number) =>
  entries.reduce((sum, entry) => sum + amount(entry), 0)

export function workOutPayslip(facts: PayFacts): Payslip {
  const parts = earnedParts(facts)
  const last = facts.days.findLast((day) => day.salary !== null)?.salary ?? []
  const fullWages = wagesOf(last)
  const overtime = toRupee(
    (fullWages * facts.overtimeMinutes * facts.overtimePercent) /
      (NORMAL_MONTH_MINUTES * 100)
  )
  const paid = facts.extras.filter((extra) => EXTRA_KINDS[extra.kind].paid)
  const taken = facts.extras.filter((extra) => !EXTRA_KINDS[extra.kind].paid)

  const earnings: PayslipLine[] = [
    ...parts
      .filter((part) => part.amount > 0)
      .map(({ name, amount }) => earning(name, amount)),
    ...(overtime > 0 ? [earning("Overtime", overtime)] : []),
    ...paid.map((extra) => earning(labelOf(extra), extra.amount)),
  ]
  const gross = add(earnings, (line) => line.amount)
  const wages =
    wagesOf(parts) +
    add(
      paid.filter((extra) => EXTRA_KINDS[extra.kind].wages),
      (extra) => extra.amount
    )
  const taxable =
    gross -
    add(
      paid.filter((extra) => !EXTRA_KINDS[extra.kind].taxed),
      (extra) => extra.amount
    )

  const { person, rules } = facts
  const pf = rules.pf && person.pf ? pfShares(rules.pf, wages, person) : NO_PF
  const esi =
    rules.esi && person.esi
      ? esiShares(rules.esi, wages, {
          fullWages,
          disabled: person.disabled,
          coveredBefore: person.esiCoveredBefore,
        })
      : NO_ESI
  const placeTax =
    rules.pt && person.professionalTax
      ? professionalTax(rules.pt, { ...facts.pt, gross: taxable })
      : 0
  const { monthsAfter, professionalTaxBefore, ...taxFacts } = facts.tax
  const incomeTax = rules.tax
    ? monthTax(rules.tax, {
        ...taxFacts,
        professionalTax: professionalTaxBefore + placeTax,
        thisMonth: taxable,
        expected: Math.round(add(last, (part) => part.amount) * monthsAfter),
      })
    : 0

  const otherDeductions = add(taken, (extra) => extra.amount)
  const beforeLoans =
    gross - pf.pfEmployee - esi.esiEmployee - placeTax - incomeTax - otherDeductions
  const loanLines = takeLoans(facts, beforeLoans)
  const loans = add(loanLines, (line) => line.amount)

  const deductions: PayslipLine[] = [
    deduction("Provident fund (PF)", pf.pfEmployee),
    deduction("State insurance (ESI)", esi.esiEmployee),
    deduction("Professional tax", placeTax),
    deduction("Income tax", incomeTax),
    ...taken.map((extra) => deduction(labelOf(extra), extra.amount)),
    ...loanLines,
  ].filter((line) => line.amount > 0)

  return {
    ...pf,
    ...esi,
    employedHalves: facts.days.length * 2,
    unpaidHalves: add(facts.days, (day) => day.unpaid),
    lines: [...earnings, ...deductions],
    shares: sharesOf(facts.days),
    gross,
    wages,
    taxable,
    professionalTax: placeTax,
    incomeTax,
    loans,
    otherDeductions,
    net: beforeLoans - loans,
    cost:
      gross -
      otherDeductions +
      pf.pfEmployer +
      pf.pension +
      pf.insurance +
      pf.pfAdmin +
      esi.esiEmployer,
  }
}

const earning = (label: string, amount: Paise): PayslipLine => ({
  kind: "earning",
  label,
  amount,
})
const deduction = (label: string, amount: Paise): PayslipLine => ({
  kind: "deduction",
  label,
  amount,
})
const labelOf = ({ kind, label }: { kind: ExtraKind; label: string }) =>
  label || EXTRA_KINDS[kind].label

const wagesOf = (parts: SalaryPart[]) =>
  countWages(
    add(
      parts.filter((part) => part.isWage),
      (part) => part.amount
    ),
    add(
      parts.filter((part) => !part.isWage),
      (part) => part.amount
    )
  )

/**
 * Every day is worth the same part of the month. Each day counts with the salary it had, so a
 * raise in the middle of a month needs nothing special. Rounded once for each part, at the end.
 */
function earnedParts({ days, daysInMonth }: PayFacts): SalaryPart[] {
  const parts = new Map<string, SalaryPart>()
  for (const day of days)
    for (const part of day.salary ?? []) {
      const known = parts.get(part.id)
      const earned = part.amount * (2 - day.unpaid)
      if (known) known.amount += earned
      else parts.set(part.id, { ...part, amount: earned })
    }
  return [...parts.values()].map((part) => ({
    ...part,
    amount: toRupee(part.amount / (daysInMonth * 2)),
  }))
}

/** Loans come last, and never take more than there is. */
function takeLoans({ loans, isLeaving }: PayFacts, available: Paise): PayslipLine[] {
  let left = Math.max(0, available)
  return loans.flatMap((loan) => {
    const amount = Math.min(isLeaving ? loan.left : loan.monthly, loan.left, left)
    left -= amount
    return amount > 0 ? [{ ...deduction("Loan paid back", amount), loanId: loan.id }] : []
  })
}

function sharesOf(days: PayDay[]): BranchShare[] {
  const shares = new Map<string, number>()
  for (const { branchId } of days) shares.set(branchId, (shares.get(branchId) ?? 0) + 1)
  return [...shares].map(([branchId, parts]) => ({ branchId, parts }))
}
