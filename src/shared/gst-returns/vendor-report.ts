import { z } from "zod"
import type { IsoDate } from "../dates"
import type { Paise } from "../money"
import { isTaxMonth, type TaxMonth } from "./periods"

/** One document a vendor reported about us, from the GSTR-2B file of the portal. */
export const vendorReportSchema = z.object({
  kind: z.enum(["invoice", "creditNote", "debitNote"]),
  vendorGstin: z.string().regex(/^[0-9A-Z]{15}$/),
  vendorName: z.string().max(200),
  number: z.string().min(1).max(50),
  date: z.iso.date(),
  taxable: z.number().int(),
  cgst: z.number().int(),
  sgst: z.number().int(),
  igst: z.number().int(),
  claimable: z.boolean(),
})
export type VendorReport = z.infer<typeof vendorReportSchema>

/** How many documents go to the server in one request. */
export const REPORTS_AT_ONCE = 300

type Json = Record<string, unknown>
const list = (value: unknown): Json[] =>
  Array.isArray(value) ? value.filter((entry) => typeof entry === "object" && entry) : []
const text = (value: unknown) =>
  value === undefined || value === null ? "" : String(value).trim()

/** "23-12-2026" becomes "2026-12-23". */
const readDate = (value: unknown): IsoDate => text(value).split("-").reverse().join("-")

const toPaise = (value: unknown): Paise => Math.round(Number(value ?? 0) * 100)

/** Amounts stand on the document itself, or only on its lines. */
function amount(document: Json, ...names: string[]): Paise {
  for (const name of names)
    if (document[name] !== undefined) return toPaise(document[name])
  return list(document.items ?? document.itms).reduce((sum, line) => {
    const name = names.find((entry) => line[entry] !== undefined)
    return sum + (name ? toPaise(line[name]) : 0)
  }, 0)
}

export type VendorReportFile = { gstin: string; month: TaxMonth; reports: VendorReport[] }

/** Reads the JSON file that the portal gives for GSTR-2B. Throws a message a person understands. */
export function readVendorReportFile(content: string): VendorReportFile {
  let file: Json
  try {
    file = JSON.parse(content) as Json
  } catch {
    throw new Error(
      "This is not a GSTR-2B JSON file. Choose JSON, not Excel, on the portal."
    )
  }
  const data = (file.data ?? file) as Json
  const documents = data.docdata as Json | undefined
  const period = text(data.rtnprd)
  const month = `${period.slice(2)}-${period.slice(0, 2)}`
  if (!documents || !isTaxMonth(month))
    throw new Error("This file is not a GSTR-2B. Download it under Returns, GSTR-2B.")

  const read = (
    vendor: Json,
    document: Json,
    number: unknown,
    kind: VendorReport["kind"]
  ) => ({
    kind,
    vendorGstin: text(vendor.ctin),
    vendorName: text(vendor.trdnm),
    number: text(number),
    date: readDate(document.dt),
    taxable: amount(document, "txval"),
    cgst: amount(document, "cgst", "camt"),
    sgst: amount(document, "sgst", "samt"),
    igst: amount(document, "igst", "iamt"),
    claimable: text(document.itcavl) !== "N",
  })
  const reports = [
    ...list(documents.b2b).flatMap((vendor) =>
      list(vendor.inv).map((document) => read(vendor, document, document.inum, "invoice"))
    ),
    ...list(documents.cdnr).flatMap((vendor) =>
      list(vendor.nt).map((document) =>
        read(
          vendor,
          document,
          document.ntnum ?? document.nt_num,
          text(document.typ ?? document.ntty).startsWith("D") ? "debitNote" : "creditNote"
        )
      )
    ),
  ]
  const broken = reports.find((report) => !vendorReportSchema.safeParse(report).success)
  if (broken)
    throw new Error(
      `Document ${broken.number || "without a number"} in this file cannot be read.`
    )
  return { gstin: text(data.gstin), month, reports }
}

/** "INV/0042-A" and "inv 42a" are the same number, typed by two people. */
export const sameNumberKey = (number: string) =>
  (number.toUpperCase().match(/[A-Z]+|\d+/g) ?? [])
    .map((part) => part.replace(/^0+(?=.)/, ""))
    .join("|")
