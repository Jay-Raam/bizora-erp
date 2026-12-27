import type { IsoDate } from "@/shared/dates"
import { OUTSIDE_INDIA } from "@/shared/india"
import type { Paise, Thousandths } from "@/shared/money"
import type { OutwardDocument, TaxLine } from "./return-data"

/** The parts of GSTR-1, worked out from one month of invoices, notes and transfers. No database. */

type Amounts = { taxable: Paise; cgst: Paise; sgst: Paise; igst: Paise }
export type RateLine = Amounts & { rate: number }
export type ReturnDocument = {
  document: OutwardDocument
  /** One line for each GST rate above zero. */
  rates: RateLine[]
}
export type HsnLine = Amounts & {
  hsn: string
  description: string
  unit: string
  quantity: Thousandths
  rate: number
}
export type NumberSeries = {
  what: "Invoices" | "Credit notes"
  from: string
  to: string
  count: number
  cancelled: number
  /** Numbers between the first and the last that this month does not use. */
  missing: number
}
export type NilLine = { registered: boolean; interState: boolean; amount: Paise }

export type Gstr1 = {
  /** Table 4: to businesses with a GSTIN, one by one. */
  b2b: ReturnDocument[]
  /** Table 5: large sales to another state without a GSTIN, one by one. */
  b2cl: ReturnDocument[]
  /** Table 7: all other sales without a GSTIN, added up. */
  b2cs: (RateLine & { placeOfSupply: string; interState: boolean })[]
  /** Table 6A: sales abroad, billed without tax. */
  exp: ReturnDocument[]
  /** Table 8: sales with no tax. */
  nil: NilLine[]
  /** Table 9B: credit notes, with and without a GSTIN. */
  cdnr: ReturnDocument[]
  cdnur: ReturnDocument[]
  /** Table 12. */
  hsnB2b: HsnLine[]
  hsnB2c: HsnLine[]
  /** Table 13. */
  series: NumberSeries[]
}

/** From this day a sale above ₹1 lakh is "large". Before, it was ₹2.5 lakh. */
const LOWER_LIMIT_FROM: IsoDate = "2024-08-01"
const isLarge = (sale: { date: IsoDate; total: Paise }) =>
  sale.total > (sale.date >= LOWER_LIMIT_FROM ? 1_00_000_00 : 2_50_000_00)

const add = (to: Amounts, line: Amounts, sign: 1 | -1 = 1) => {
  for (const key of ["taxable", "cgst", "sgst", "igst"] as const)
    to[key] += sign * line[key]
}
const nothing = (): Amounts => ({ taxable: 0, cgst: 0, sgst: 0, igst: 0 })

/** Adds lines up under a key, and keeps the order in which the keys first came. */
class Sums<Extra extends object> {
  private readonly all = new Map<string, Extra & Amounts>()
  add(key: string, extra: Extra, line: Amounts, sign: 1 | -1 = 1) {
    if (!this.all.has(key)) this.all.set(key, { ...extra, ...nothing() })
    const known = this.all.get(key)!
    add(known, line, sign)
    return known
  }
  get values() {
    return [...this.all.values()]
  }
}

function byRate(lines: TaxLine[]): RateLine[] {
  const sums = new Sums<{ rate: number }>()
  for (const line of lines)
    if (line.rate > 0) sums.add(String(line.rate), { rate: line.rate }, line)
  return sums.values.sort((a, b) => a.rate - b.rate)
}

export function buildGstr1(all: OutwardDocument[]): Gstr1 {
  const valid = all.filter((document) => !document.cancelled)
  const parts: Pick<Gstr1, "b2b" | "b2cl" | "cdnr" | "cdnur" | "exp"> = {
    exp: [],
    b2b: [],
    b2cl: [],
    cdnr: [],
    cdnur: [],
  }
  const small = new Sums<{ rate: number; placeOfSupply: string; interState: boolean }>()
  const nil = new Map<string, NilLine>()
  const hsn = { b2b: new HsnSums(), b2c: new HsnSums() }

  for (const document of valid) {
    const isNote = document.kind === "creditNote"
    const sign = isNote ? -1 : 1
    const registered = document.partyGstin !== null
    const { interState, placeOfSupply } = document
    const rates = byRate(document.lines)

    const isExport = placeOfSupply === OUTSIDE_INDIA
    if (isExport) {
      // One line of its own for each paper, whatever the rates of its items would be.
      const whole = nothing()
      for (const line of document.lines) add(whole, line)
      const entry = { document, rates: [{ rate: 0, ...whole }] }
      parts[isNote ? "cdnur" : "exp"].push(entry)
    }
    for (const line of document.lines) {
      hsn[registered ? "b2b" : "b2c"].add(line, sign)
      // Exports are zero rated, which is not the same as nil rated.
      if (line.rate > 0 || isExport) continue
      const key = `${registered} ${interState}`
      const known = nil.get(key) ?? { registered, interState, amount: 0 }
      nil.set(key, { ...known, amount: known.amount + sign * line.taxable })
    }
    if (rates.length === 0 || isExport) continue
    // A note goes where its invoice went, whatever its own size.
    const large =
      interState && isLarge(isNote && document.source ? document.source : document)
    if (registered) parts[isNote ? "cdnr" : "b2b"].push({ document, rates })
    else if (large) parts[isNote ? "cdnur" : "b2cl"].push({ document, rates })
    else {
      for (const line of rates) {
        const key = `${placeOfSupply} ${line.rate} ${interState}`
        small.add(key, { rate: line.rate, placeOfSupply, interState }, line, sign)
      }
    }
  }
  return {
    ...parts,
    b2cs: small.values.sort(
      (a, b) => a.placeOfSupply.localeCompare(b.placeOfSupply) || a.rate - b.rate
    ),
    nil: [...nil.values()].filter((line) => line.amount !== 0),
    hsnB2b: hsn.b2b.values,
    hsnB2c: hsn.b2c.values,
    series: numberSeries(all),
  }
}

class HsnSums {
  private readonly sums = new Sums<Omit<HsnLine, keyof Amounts>>()
  add(line: TaxLine, sign: 1 | -1) {
    const { hsn, unit, rate, description } = line
    const known = this.sums.add(
      `${hsn} ${unit} ${rate}`,
      { hsn, unit, rate, description, quantity: 0 },
      line,
      sign
    )
    known.quantity += sign * line.quantity
  }
  get values() {
    return this.sums.values.sort((a, b) => a.hsn.localeCompare(b.hsn) || a.rate - b.rate)
  }
}

/** The first and last number of each unbroken series, such as "CHN/2627/0001" to "CHN/2627/0042". */
function numberSeries(all: OutwardDocument[]): NumberSeries[] {
  const groups = new Map<string, { document: OutwardDocument; count: number }[]>()
  for (const document of all) {
    const [, prefix, digits] = /^(.*?)(\d+)$/.exec(document.number)!
    groups.set(prefix, [
      ...(groups.get(prefix) ?? []),
      { document, count: Number(digits) },
    ])
  }
  return [...groups.values()].map((group) => {
    const sorted = group.sort((a, b) => a.count - b.count)
    const [first, last] = [sorted[0], sorted[sorted.length - 1]]
    return {
      what: first.document.kind === "creditNote" ? "Credit notes" : "Invoices",
      from: first.document.number,
      to: last.document.number,
      count: sorted.length,
      cancelled: sorted.filter(({ document }) => document.cancelled).length,
      missing: last.count - first.count + 1 - sorted.length,
    }
  })
}

/** Tax and sales of the whole month, to compare with GSTR-3B and the books. */
export function totalsOf({ b2b, b2cl, b2cs, cdnr, cdnur, exp, nil }: Gstr1) {
  const taxed = nothing()
  for (const { rates } of [...b2b, ...b2cl]) for (const line of rates) add(taxed, line)
  for (const { rates } of [...cdnr, ...cdnur])
    for (const line of rates) add(taxed, line, -1)
  for (const line of b2cs) add(taxed, line)
  for (const { rates } of exp) for (const line of rates) add(taxed, line)
  return { ...taxed, nil: nil.reduce((sum, line) => sum + line.amount, 0) }
}
