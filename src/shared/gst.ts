import { OUTSIDE_INDIA } from "./india"
import { addDays, financialYear, startOfFinancialYear, type IsoDate } from "./dates"
import {
  multiplyByQuantity,
  percentOf,
  shareOf,
  sum,
  type BasisPoints,
  type Paise,
  type Thousandths,
} from "./money"
import type { Side } from "./trade/document-kinds"

/** On this day the 12% and 28% rates ended and the 40% rate began. */
const NEW_RATES_FROM: IsoDate = "2025-09-22"

const RATES: { rate: BasisPoints; from?: IsoDate; until?: IsoDate }[] = [
  { rate: 0 },
  { rate: 25 },
  { rate: 300 },
  { rate: 500 },
  { rate: 1200, until: addDays(NEW_RATES_FROM, -1) },
  { rate: 1800 },
  { rate: 2800, until: addDays(NEW_RATES_FROM, -1) },
  { rate: 4000, from: NEW_RATES_FROM },
]

/** The GST rates the law had on a day. */
export function gstRatesOn(date: IsoDate): BasisPoints[] {
  return RATES.filter(
    ({ from, until }) => (!from || date >= from) && (!until || date <= until)
  ).map(({ rate }) => rate)
}

export const formatRate = (rate: BasisPoints) => `${rate / 100}%`

export type LineInput = {
  quantity: Thousandths
  rate: Paise
  discount: BasisPoints
  gstRate: BasisPoints
}

export type Taxes = { cgst: Paise; sgst: Paise; igst: Paise }
export type LineAmounts = Taxes & { taxable: Paise }

/**
 * Within one state the tax is split equally into CGST and SGST.
 * Between states the whole tax is IGST.
 */
export function taxOn(taxable: Paise, gstRate: BasisPoints, interState: boolean): Taxes {
  if (interState) return { cgst: 0, sgst: 0, igst: percentOf(taxable, gstRate) }
  // Half of the rate, worked out as the full rate on half the base so that 0.25% stays exact.
  const half = shareOf(taxable, gstRate, 20_000)
  return { cgst: half, sgst: half, igst: 0 }
}

export function lineAmounts(line: LineInput, interState: boolean): LineAmounts {
  const gross = multiplyByQuantity(line.rate, line.quantity)
  const taxable = gross - percentOf(gross, line.discount)
  return { taxable, ...taxOn(taxable, line.gstRate, interState) }
}

export function addAmounts(lines: LineAmounts[]): LineAmounts & { tax: Paise } {
  const add = (key: keyof LineAmounts) => sum(lines.map((line) => line[key]))
  const [taxable, cgst, sgst, igst] = [
    add("taxable"),
    add("cgst"),
    add("sgst"),
    add("igst"),
  ]
  return { taxable, cgst, sgst, igst, tax: cgst + sgst + igst }
}

type Business = { stateCode: string; gstin: string | null }

/** Which GST a document has. Used by the form for its totals, and by the server, which decides. */
export function taxTreatment(facts: {
  side: Side
  branch: Business
  contact: Business
  placeOfSupply: string
  reverseCharge: boolean
}) {
  const isSale = facts.side === "sales"
  const seller = isSale ? facts.branch : facts.contact
  // Goods are bought for the branch, so a purchase is always supplied in its state.
  const placeOfSupply = isSale ? facts.placeOfSupply : facts.branch.stateCode
  const reverseCharge = !isSale && facts.reverseCharge
  // Sales abroad are billed without tax, under a letter of undertaking.
  const isExport = isSale && facts.placeOfSupply === OUTSIDE_INDIA
  return {
    placeOfSupply,
    reverseCharge,
    interState: seller.stateCode !== placeOfSupply,
    /** Only a registered business may charge GST. Under reverse charge the buyer works it out. */
    hasGst: reverseCharge || (!isExport && seller.gstin !== null),
  }
}

/**
 * GST can be reduced by a note only until 30 November after the financial year of the invoice
 * (CGST Act, section 34).
 */
export function lastDayToReduceGst(invoiceDate: IsoDate): IsoDate {
  return `${Number(startOfFinancialYear(invoiceDate).slice(0, 4)) + 1}-11-30`
}

const MAX_NUMBER_LENGTH = 16

/**
 * "CHN/2627/0001". The law allows 16 characters at most, and numbers in one unbroken series for
 * each financial year. The letter keeps the series of notes and orders apart.
 */
export function documentNumber(
  branchCode: string,
  date: IsoDate,
  letter: string,
  count: number
): string {
  const number = `${branchCode}/${financialYear(date).replace("-", "")}/${letter}${String(count).padStart(4, "0")}`
  if (number.length > MAX_NUMBER_LENGTH)
    throw new Error(`Document number ${number} is too long`)
  return number
}
