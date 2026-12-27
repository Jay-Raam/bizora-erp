import type { Paise } from "../money"

export type TaxAmounts = { igst: Paise; cgst: Paise; sgst: Paise }
export const NO_TAX: TaxAmounts = { igst: 0, cgst: 0, sgst: 0 }

export type SetOff = {
  /** Credit used, named "credit > tax". */
  used: Record<
    | "igst>igst"
    | "igst>cgst"
    | "igst>sgst"
    | "cgst>cgst"
    | "cgst>igst"
    | "sgst>sgst"
    | "sgst>igst",
    Paise
  >
  /** Still to be paid in money. */
  cash: TaxAmounts
  /** Credit left for next month. */
  left: TaxAmounts
}

/**
 * Uses input credit for the tax on sales, in the order of section 49 and rule 88A of the CGST law:
 * IGST credit has to be used up first, for IGST and then for the other two in any order. CGST and
 * SGST credit each pay their own tax and then IGST, but never each other.
 */
export function setOff(tax: TaxAmounts, credit: TaxAmounts): SetOff {
  const cash = { ...tax }
  const left = { ...credit }
  const used = {} as SetOff["used"]
  const pay = (from: keyof TaxAmounts, to: keyof TaxAmounts, most = Infinity) => {
    const amount = Math.max(0, Math.min(left[from], cash[to], most))
    left[from] -= amount
    cash[to] -= amount
    const name = `${from}>${to}` as keyof SetOff["used"]
    used[name] = (used[name] ?? 0) + amount
  }

  pay("igst", "igst")
  // First where a tax has too little credit of its own, so that less has to be paid in money.
  pay("igst", "cgst", cash.cgst - left.cgst)
  pay("igst", "sgst", cash.sgst - left.sgst)
  pay("igst", "cgst")
  pay("igst", "sgst")
  pay("cgst", "cgst")
  pay("sgst", "sgst")
  pay("cgst", "igst")
  pay("sgst", "igst")
  return { used, cash, left }
}
