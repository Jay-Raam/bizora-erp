import { addMonths, startOfFinancialYear, type IsoDate } from "./dates"
import type { Paise } from "./money"

/**
 * Tax that a company holds back from a resident vendor and pays to the government: section 393(1)
 * of the Income-tax Act, 2025, which replaced 194C, 194J and the others on 1 April 2026. Rates and
 * limits were looked up on 1 January 2027 and need the check of an accountant. Left out: payments
 * abroad, advances, certificates for a lower rate, and what only a few companies ever pay.
 */

const RUPEES = 100
const LAKH = 100_000 * RUPEES

type Rule = {
  label: string
  /** In hundredths of a percent. Some vendors have a rate of their own by what they are. */
  rate: number
  personRate?: number
  /** The number to choose on the income tax portal. Its own list decides. */
  code: string
  personCode?: string
  /** Counted from the first of the month, or from April. */
  per: "month" | "year"
  /** Nothing is held back until all bills of that time together are above it. */
  limit: Paise
  /** One bill above this counts by itself. */
  single?: Paise
  /** Only what is above the limit is taxed, and not everything once it is crossed. */
  onlyAbove?: boolean
  withoutPan?: number
}

export const TDS_KINDS = {
  contractor: {
    label: "Contractor or job work",
    rate: 200,
    personRate: 100,
    code: "1024",
    personCode: "1023",
    per: "year",
    limit: 1 * LAKH,
    single: 30_000 * RUPEES,
  },
  professional: {
    label: "Professional fees",
    rate: 1000,
    code: "1027",
    per: "year",
    limit: 50_000 * RUPEES,
  },
  technical: {
    label: "Technical services or call centre",
    rate: 200,
    code: "1026",
    per: "year",
    limit: 50_000 * RUPEES,
  },
  director: {
    label: "Fees of a director",
    rate: 1000,
    code: "1028",
    per: "year",
    limit: 0,
  },
  commission: {
    label: "Commission or brokerage",
    rate: 200,
    code: "1006",
    per: "year",
    limit: 20_000 * RUPEES,
  },
  rentBuilding: {
    label: "Rent of land, building or furniture",
    rate: 1000,
    code: "1009",
    per: "month",
    limit: 50_000 * RUPEES,
  },
  rentMachine: {
    label: "Rent of plant or machinery",
    rate: 200,
    code: "1008",
    per: "month",
    limit: 50_000 * RUPEES,
  },
  goods: {
    label: "Goods, when we turn over more than 10 crore",
    rate: 10,
    code: "1031",
    per: "year",
    limit: 50 * LAKH,
    onlyAbove: true,
    withoutPan: 500,
  },
} as const satisfies Record<string, Rule>

export type TdsKind = keyof typeof TDS_KINDS
export const ALL_TDS_KINDS = Object.keys(TDS_KINDS) as [TdsKind, ...TdsKind[]]
const ruleOf = (kind: TdsKind): Rule => TDS_KINDS[kind]

const WITHOUT_PAN = 2000

export const PAN = /^[A-Z]{3}[ABCFGHJLPT][A-Z]\d{4}[A-Z]$/
/** A GSTIN holds the PAN of its business. */
export const panOf = (gstin: string | null, pan: string | null): string | null =>
  gstin ? gstin.slice(2, 12) : pan || null
/** The fourth letter tells a person (P) or a family (H) from a company or firm. */
const isPerson = (pan: string | null) => pan !== null && /^...[PH]/.test(pan)

export function tdsRate(kind: TdsKind, pan: string | null): number {
  const rule = ruleOf(kind)
  const usual = isPerson(pan) ? (rule.personRate ?? rule.rate) : rule.rate
  return pan ? usual : Math.max(usual, rule.withoutPan ?? WITHOUT_PAN)
}
export const tdsCode = (kind: TdsKind, pan: string | null): string => {
  const rule = ruleOf(kind)
  return isPerson(pan) ? (rule.personCode ?? rule.code) : rule.code
}

/** The days whose bills count together with one of this date. */
export function tdsPeriod(kind: TdsKind, date: IsoDate): { from: IsoDate; to: IsoDate } {
  if (ruleOf(kind).per === "month") {
    const from = `${date.slice(0, 7)}-01`
    return { from, to: lastDayBefore(addMonths(from, 1)) }
  }
  const from = startOfFinancialYear(date)
  return { from, to: lastDayBefore(addMonths(from, 12)) }
}
const lastDayBefore = (date: IsoDate) =>
  new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10)

export type Tds = { base: Paise; rate: number; tax: Paise }
export const NO_TDS: Tds = { base: 0, rate: 0, tax: 0 }

/**
 * What is held back from one bill. `before` is what the other bills of the same kind and time came
 * to, and how much of that was taxed already: the bill that crosses a limit catches up for them.
 * GST is never part of these amounts.
 */
export function workOutTds(
  kind: TdsKind,
  bill: { amount: Paise; total: Paise; pan: string | null },
  before: { amount: Paise; taxed: Paise }
): Tds {
  const { limit, single, onlyAbove } = ruleOf(kind)
  const together = before.amount + bill.amount
  const wanted =
    together > limit
      ? (onlyAbove ? together - limit : together) - before.taxed
      : single !== undefined && bill.amount > single
        ? bill.amount
        : 0
  if (wanted <= 0) return NO_TDS
  const rate = tdsRate(kind, bill.pan)
  // In whole rupees, as it is paid.
  const tax = Math.round((wanted * rate) / 10_000 / RUPEES) * RUPEES
  if (tax <= bill.total) return { base: wanted, rate, tax }
  // A small bill cannot hold all of it. The next one catches up.
  const most = Math.floor(bill.total / RUPEES) * RUPEES
  return { base: Math.floor((most * 10_000) / rate), rate, tax: most }
}

/** The tax of a month is paid by the 7th of the next one, and that of March by 30 April. */
export const tdsDueOn = (month: string): IsoDate =>
  month.endsWith("-03")
    ? `${month.slice(0, 4)}-04-30`
    : `${addMonths(`${month}-01`, 1).slice(0, 8)}07`

/** When the statement of a quarter (Form 140, once 26Q) is due. Quarter 1 starts in April. */
export const tdsReturnDueOn = (year: number, quarter: number): IsoDate =>
  [`${year}-07-31`, `${year}-10-31`, `${year + 1}-01-31`, `${year + 1}-05-31`][
    quarter - 1
  ]
