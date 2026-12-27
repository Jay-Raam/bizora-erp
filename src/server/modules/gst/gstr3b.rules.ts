import { OUTSIDE_INDIA } from "@/shared/india"
import {
  NO_TAX,
  setOff,
  type SetOff,
  type TaxAmounts,
} from "@/shared/gst-returns/set-off"
import type { Paise } from "@/shared/money"
import { totalsOf, type Gstr1 } from "./gstr1.rules"
import type { InwardDocument } from "./return-data"

/** GSTR-3B, worked out from the month's GSTR-1 and purchases. No database. */

type Amounts = TaxAmounts & { taxable: Paise }

export type Gstr3b = {
  /** 3.1(a), sales with tax. */
  sales: Amounts
  /** 3.1(c), sales with no tax. */
  nil: Paise
  /** 3.1(b), sales abroad: taxable value billed without tax. */
  zeroRated: Paise
  /** 3.1(d), purchases where we pay the tax ourselves. */
  reverseCharge: Amounts
  /** 3.2, sales to other states without a GSTIN. */
  unregistered: { placeOfSupply: string; taxable: Paise; igst: Paise }[]
  /** 4(A)(3) and 4(A)(5), tax that can be claimed. */
  reverseChargeCredit: TaxAmounts
  otherCredit: TaxAmounts
  /** Left over from the month before. */
  opening: TaxAmounts
  /** Table 6: how the tax on sales is paid. */
  payment: SetOff
  /** Reverse charge can only be paid in money, never with credit. */
  reverseChargeCash: TaxAmounts
}

const sumOf = (documents: InwardDocument[]): Amounts => {
  const total = { taxable: 0, ...NO_TAX }
  for (const document of documents) {
    const sign = document.kind === "debitNote" ? -1 : 1
    for (const key of ["taxable", "igst", "cgst", "sgst"] as const)
      total[key] += sign * document[key]
  }
  return total
}
const plus = (a: TaxAmounts, b: TaxAmounts): TaxAmounts => ({
  igst: a.igst + b.igst,
  cgst: a.cgst + b.cgst,
  sgst: a.sgst + b.sgst,
})
const only = ({ igst, cgst, sgst }: TaxAmounts): TaxAmounts => ({ igst, cgst, sgst })
const above = (amounts: TaxAmounts): TaxAmounts => ({
  igst: Math.max(0, amounts.igst),
  cgst: Math.max(0, amounts.cgst),
  sgst: Math.max(0, amounts.sgst),
})
const below = ({ igst, cgst, sgst }: TaxAmounts): TaxAmounts =>
  above({ igst: -igst, cgst: -cgst, sgst: -sgst })

export function buildGstr3b(
  gstr1: Gstr1,
  inward: InwardDocument[],
  opening: TaxAmounts
): Gstr3b {
  const { nil, ...all } = totalsOf(gstr1)
  const abroad = (list: Gstr1["exp"]) =>
    list
      .filter(({ document }) => document.placeOfSupply === OUTSIDE_INDIA)
      .reduce((sum, { rates }) => sum + rates[0].taxable, 0)
  const zeroRated = abroad(gstr1.exp) - abroad(gstr1.cdnur)
  const sales = { ...all, taxable: all.taxable - zeroRated }
  const reverseCharge = sumOf(inward.filter((document) => document.reverseCharge))
  const otherCredit = only(sumOf(inward.filter((document) => !document.reverseCharge)))
  const reverseChargeCredit = only(reverseCharge)

  const unregistered = new Map<
    string,
    { placeOfSupply: string; taxable: Paise; igst: Paise }
  >()
  const count = (placeOfSupply: string, taxable: Paise, igst: Paise) => {
    const known = unregistered.get(placeOfSupply) ?? {
      placeOfSupply,
      taxable: 0,
      igst: 0,
    }
    unregistered.set(placeOfSupply, {
      placeOfSupply,
      taxable: known.taxable + taxable,
      igst: known.igst + igst,
    })
  }
  for (const [list, sign] of [
    [gstr1.b2cl, 1],
    [gstr1.cdnur, -1],
  ] as const) {
    for (const { document, rates } of list.filter(
      (entry) => entry.document.placeOfSupply !== OUTSIDE_INDIA
    ))
      for (const line of rates)
        count(document.placeOfSupply, sign * line.taxable, sign * line.igst)
  }
  for (const line of gstr1.b2cs)
    if (line.interState) count(line.placeOfSupply, line.taxable, line.igst)

  // More taken back than charged or claimed swaps sides: it is owed, or it is credit.
  const credit = plus(plus(otherCredit, reverseChargeCredit), opening)
  const owed = only(sales)
  return {
    sales,
    zeroRated,
    nil,
    reverseCharge,
    unregistered: [...unregistered.values()].sort((a, b) =>
      a.placeOfSupply.localeCompare(b.placeOfSupply)
    ),
    reverseChargeCredit,
    otherCredit,
    opening,
    payment: setOff(plus(above(owed), below(credit)), plus(above(credit), below(owed))),
    reverseChargeCash: above(reverseCharge),
  }
}
