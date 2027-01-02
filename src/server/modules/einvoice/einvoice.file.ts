import type { IsoDate } from "@/shared/dates"
import { OUTSIDE_INDIA } from "@/shared/india"
import type { TransportValues } from "@/shared/trade/einvoice"

/**
 * The e-invoice (INV-01, version 1.1) as the government's portal takes it. Field names follow the
 * schema at einv-apisandbox.nic.in. No database here.
 */

type Party = { name: string; gstin: string | null; address: string; stateCode: string }

export type EinvoiceDocument = {
  kind: "invoice" | "creditNote"
  number: string
  date: IsoDate
  placeOfSupply: string
  taxable: number
  cgst: number
  sgst: number
  igst: number
  total: number
  seller: Party
  buyer: Party
  lines: {
    description: string
    hsn: string
    unit: string
    quantity: number
    rate: number
    gstRate: number
    taxable: number
    cgst: number
    sgst: number
    igst: number
  }[]
}

/** The portal's own codes for units. What it does not know is "others". */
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

const rupees = (paise: number) => Math.round(paise) / 100
const portalDate = (date: IsoDate) => date.split("-").reverse().join("/")

const pinOf = (address: string) => /\b([1-9]\d{5})\b/.exec(address)?.[1]

/** The town is taken to be the last part of the address before the PIN. */
function townOf(address: string): string {
  const pin = pinOf(address)
  const before = pin ? address.slice(0, address.indexOf(pin)) : address
  const parts = before
    .split(/[,\n]/)
    .map((part) => part.replace(/[-–\s]+$/, "").trim())
    .filter(Boolean)
  return (parts.at(-1) ?? "").slice(0, 50)
}

/** What stops the portal from taking it, in words that say what to put right. */
export function problemsOf({ seller, buyer, lines, number }: EinvoiceDocument): string[] {
  const problems: string[] = []
  const isExport = buyer.stateCode === OUTSIDE_INDIA
  if (!seller.gstin) problems.push("The branch has no GSTIN.")
  if (!buyer.gstin && !isExport)
    problems.push("E-invoices are for buyers with a GSTIN, and for exports.")
  for (const [who, party] of [
    ["branch", seller],
    ["customer", buyer],
  ] as const) {
    if (who === "customer" && isExport) continue
    if (!pinOf(party.address))
      problems.push(`Add the 6-digit PIN code to the address of the ${who}.`)
    else if (townOf(party.address).length < 3)
      problems.push(`Write the town before the PIN code in the address of the ${who}.`)
  }
  if (number.length > 16)
    problems.push("The portal takes numbers of 16 characters at most.")
  if (lines.some((line) => !/^(\d{4}|\d{6}|\d{8})$/.test(line.hsn)))
    problems.push("Every line needs an HSN or SAC code.")
  return problems
}

export function einvoiceFile(
  document: EinvoiceDocument,
  transport: TransportValues | null
): string {
  const { seller, buyer } = document
  const isExport = buyer.stateCode === OUTSIDE_INDIA
  const address = (party: Party) => party.address.replace(/\s+/g, " ").trim()

  const invoice = {
    Version: "1.1",
    TranDtls: { TaxSch: "GST", SupTyp: isExport ? "EXPWOP" : "B2B", RegRev: "N" },
    DocDtls: {
      Typ: document.kind === "creditNote" ? "CRN" : "INV",
      No: document.number,
      Dt: portalDate(document.date),
    },
    SellerDtls: {
      Gstin: seller.gstin,
      LglNm: seller.name.slice(0, 100),
      Addr1: address(seller).slice(0, 100),
      Loc: townOf(seller.address),
      Pin: Number(pinOf(seller.address)),
      Stcd: seller.stateCode,
    },
    BuyerDtls: {
      Gstin: isExport ? "URP" : buyer.gstin,
      LglNm: buyer.name.slice(0, 100),
      Pos: document.placeOfSupply,
      Addr1: address(buyer).slice(0, 100) || "Outside India",
      Loc: isExport ? "Outside India" : townOf(buyer.address),
      Pin: isExport ? 999999 : Number(pinOf(buyer.address)),
      Stcd: buyer.stateCode,
    },
    ItemList: document.lines.map((line, index) => {
      const gross = Math.round((line.quantity * line.rate) / 1000)
      return {
        SlNo: String(index + 1),
        PrdDesc: line.description.slice(0, 300),
        IsServc: line.hsn.startsWith("99") ? "Y" : "N",
        HsnCd: line.hsn,
        Qty: line.quantity / 1000,
        Unit: UNIT_CODES[line.unit] ?? "OTH",
        UnitPrice: rupees(line.rate),
        TotAmt: rupees(gross),
        Discount: rupees(gross - line.taxable),
        AssAmt: rupees(line.taxable),
        GstRt: line.gstRate / 100,
        IgstAmt: rupees(line.igst),
        CgstAmt: rupees(line.cgst),
        SgstAmt: rupees(line.sgst),
        TotItemVal: rupees(line.taxable + line.cgst + line.sgst + line.igst),
      }
    }),
    ValDtls: {
      AssVal: rupees(document.taxable),
      CgstVal: rupees(document.cgst),
      SgstVal: rupees(document.sgst),
      IgstVal: rupees(document.igst),
      TotInvVal: rupees(document.total),
    },
    ...(transport && {
      EwbDtls: {
        ...(transport.transporterGstin && { TransId: transport.transporterGstin }),
        TransMode: "1",
        Distance: transport.distance,
        VehNo: transport.vehicleNumber,
        VehType: "R",
      },
    }),
  }
  // The bulk upload takes a list, also of one.
  return JSON.stringify([invoice], null, 2)
}
