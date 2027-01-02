import { OUTSIDE_INDIA } from "@/shared/india"
import type { TaxMonth } from "@/shared/gst-returns/periods"
import type { IsoDate } from "@/shared/dates"
import type { Paise } from "@/shared/money"
import type { Gstr1, HsnLine, RateLine, ReturnDocument } from "./gstr1.rules"

/**
 * The GSTR-1 file for the government's portal. The portal publishes no official description of
 * it, so this follows the layout its offline tool is known to write. People are told to open the
 * file in that tool first, which checks every line.
 */

const rupees = (amount: Paise) => Math.round(amount) / 100
const portalDate = (date: IsoDate) => date.split("-").reverse().join("-")
const portalMonth = (month: TaxMonth) => month.slice(5) + month.slice(0, 4)

/** Names the government uses for units. */
const UNIT_CODES: Record<string, string> = {
  pcs: "PCS",
  m: "MTR",
  kg: "KGS",
  g: "GMS",
  l: "LTR",
  box: "BOX",
  pack: "PAC",
  carton: "CTN",
  bag: "BAG",
  bundle: "BDL",
  bottle: "BTL",
  roll: "ROL",
  dozen: "DOZ",
  pair: "PRS",
  set: "SET",
}
const isService = (hsn: string) => hsn.startsWith("99")

const taxes = ({ cgst, sgst, igst }: RateLine | HsnLine, interState: boolean) =>
  interState ? { iamt: rupees(igst) } : { camt: rupees(cgst), samt: rupees(sgst) }

const itemsOf = ({ rates, document }: ReturnDocument) =>
  rates.map((line, index) => ({
    num: index + 1,
    itm_det: {
      rt: line.rate / 100,
      txval: rupees(line.taxable),
      ...taxes(line, document.interState),
      csamt: 0,
    },
  }))

/** Puts entries with the same key together, as the portal wants. */
function groupBy<Entry, Key extends string>(
  entries: Entry[],
  name: Key,
  keyOf: (entry: Entry) => string,
  list: string,
  write: (entry: Entry) => object
) {
  const groups = new Map<string, object[]>()
  for (const entry of entries)
    groups.set(keyOf(entry), [...(groups.get(keyOf(entry)) ?? []), write(entry)])
  return [...groups].map(([key, values]) => ({ [name]: key, [list]: values }))
}

export function gstr1File(gstin: string, month: TaxMonth, parts: Gstr1): string {
  const { b2b, b2cl, b2cs, cdnr, cdnur, exp, nil, hsnB2b, hsnB2c, series } = parts
  const invoice = (entry: ReturnDocument) => ({
    inum: entry.document.number,
    idt: portalDate(entry.document.date),
    val: rupees(entry.document.total),
  })
  const note = (entry: ReturnDocument) => ({
    ntty: "C",
    nt_num: entry.document.number,
    nt_dt: portalDate(entry.document.date),
    val: rupees(entry.document.total),
    pos: entry.document.placeOfSupply,
  })
  const sections = {
    b2b: groupBy(
      b2b,
      "ctin",
      (entry) => entry.document.partyGstin!,
      "inv",
      (entry) => ({
        ...invoice(entry),
        pos: entry.document.placeOfSupply,
        rchrg: "N",
        inv_typ: "R",
        itms: itemsOf(entry),
      })
    ),
    b2cl: groupBy(
      b2cl,
      "pos",
      (entry) => entry.document.placeOfSupply,
      "inv",
      (entry) => ({ ...invoice(entry), itms: itemsOf(entry) })
    ),
    b2cs: b2cs.map((line) => ({
      sply_ty: line.interState ? "INTER" : "INTRA",
      pos: line.placeOfSupply,
      typ: "OE",
      rt: line.rate / 100,
      txval: rupees(line.taxable),
      ...taxes(line, line.interState),
      csamt: 0,
    })),
    cdnr: groupBy(
      cdnr,
      "ctin",
      (entry) => entry.document.partyGstin!,
      "nt",
      (entry) => ({ ...note(entry), rchrg: "N", inv_typ: "R", itms: itemsOf(entry) })
    ),
    cdnur: cdnur.map((entry) => ({
      typ: entry.document.placeOfSupply === OUTSIDE_INDIA ? "EXPWOP" : "B2CL",
      ...note(entry),
      itms: itemsOf(entry),
    })),
    exp: exp.length
      ? [
          {
            exp_typ: "WOPAY",
            inv: exp.map((entry) => ({
              ...invoice(entry),
              itms: entry.rates.map((line) => ({
                txval: rupees(line.taxable),
                rt: 0,
                iamt: 0,
                csamt: 0,
              })),
            })),
          },
        ]
      : [],
  }
  const hsn = (lines: HsnLine[]) =>
    lines.map((line, index) => ({
      num: index + 1,
      hsn_sc: line.hsn,
      desc: line.description.slice(0, 30),
      uqc: isService(line.hsn) ? "NA" : (UNIT_CODES[line.unit] ?? "OTH"),
      qty: isService(line.hsn) ? 0 : line.quantity / 1000,
      rt: line.rate / 100,
      txval: rupees(line.taxable),
      iamt: rupees(line.igst),
      camt: rupees(line.cgst),
      samt: rupees(line.sgst),
      csamt: 0,
    }))
  const documentTypes = [
    { doc_num: 1, what: "Invoices" },
    { doc_num: 5, what: "Credit notes" },
  ].map(({ doc_num, what }) => ({
    doc_num,
    docs: series
      .filter((entry) => entry.what === what)
      .map((entry, index) => ({
        num: index + 1,
        from: entry.from,
        to: entry.to,
        totnum: entry.count,
        cancel: entry.cancelled,
        net_issue: entry.count - entry.cancelled,
      })),
  }))

  return JSON.stringify(
    {
      gstin,
      fp: portalMonth(month),
      // Parts with nothing in them are left out.
      ...Object.fromEntries(
        Object.entries(sections).filter(([, list]) => list.length > 0)
      ),
      ...(nil.length > 0 && {
        nil: {
          inv: nil.map((line) => ({
            sply_ty: `${line.interState ? "INTR" : "INTRA"}${line.registered ? "B2B" : "B2C"}`,
            nil_amt: rupees(line.amount),
            expt_amt: 0,
            ngsup_amt: 0,
          })),
        },
      }),
      hsn: { hsn_b2b: hsn(hsnB2b), hsn_b2c: hsn(hsnB2c) },
      doc_issue: { doc_det: documentTypes.filter((type) => type.docs.length > 0) },
    },
    null,
    1
  )
}
