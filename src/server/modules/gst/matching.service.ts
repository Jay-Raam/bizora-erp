import "server-only"
import { and, eq, ne, sql } from "drizzle-orm"
import { formatMonth, type IsoDate } from "@/shared/dates"
import { isTaxMonth, type TaxMonth } from "@/shared/gst-returns/periods"
import { sameNumberKey, type VendorReport } from "@/shared/gst-returns/vendor-report"
import type { Paise } from "@/shared/money"
import { DOCUMENT_KINDS } from "@/shared/trade/document-kinds"
import { vendorReports } from "../../db/schema"
import { AppError, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"
import { select } from "../reports/figures"

export const MATCH_RESULTS = ["same", "different", "onlyVendor", "onlyBooks"] as const
export type MatchResult = (typeof MATCH_RESULTS)[number]

type Amounts = { taxable: Paise; tax: Paise }
export type MatchedDocument = {
  id: string
  result: MatchResult
  vendor: string
  number: string
  date: IsoDate
  vendorSays: Amounts | null
  booksSay: Amounts | null
  claimable: boolean
  link: string | null
}

function checkPlace({ access }: Workspace, gstin: string, month: TaxMonth) {
  if (!access.branches.some((branch) => branch.gstin === gstin))
    throw notFound("The GSTIN")
  if (!isTaxMonth(month)) throw new AppError("INVALID", "Choose a month.", "month")
}

/**
 * Keeps what the vendors reported. A large file comes in several parts: the first replaces what
 * was there for this month, and the others add to it.
 */
export async function saveVendorReports(
  workspace: Workspace,
  gstin: string,
  month: TaxMonth,
  reports: VendorReport[],
  isFirst: boolean
) {
  const { tx, access } = workspace
  checkPlace(workspace, gstin, month)
  const orgId = access.organisation.id
  if (isFirst) {
    await tx
      .delete(vendorReports)
      .where(
        and(
          eq(vendorReports.orgId, orgId),
          eq(vendorReports.gstin, gstin),
          eq(vendorReports.period, month)
        )
      )
    await recordHistory(workspace, {
      action: "gst.vendorReport",
      entityType: "gstReturn",
      label: `GSTR-2B, ${formatMonth(month)}, ${gstin}`,
    })
  }
  if (reports.length > 0)
    await tx
      .insert(vendorReports)
      .values(reports.map((report) => ({ ...report, orgId, gstin, period: month })))
}

type Booked = {
  id: string
  kind: "bill" | "debitNote"
  vendor: string
  vendorGstin: string
  number: string
  date: IsoDate
  month: TaxMonth
  taxable: Paise
  tax: Paise
}

/** Rounding to whole rupees on one side is not a difference. */
const TOLERANCE: Paise = 100
const isClose = (a: Amounts, b: Amounts) =>
  Math.abs(a.taxable - b.taxable) <= TOLERANCE && Math.abs(a.tax - b.tax) <= TOLERANCE

const keyOf = (vendorGstin: string, number: string, isNote: boolean) =>
  `${vendorGstin} ${isNote} ${sameNumberKey(number)}`

/** Compares what vendors reported for a month with our own bills and debit notes. */
export async function matchPurchases(
  workspace: Workspace,
  gstin: string,
  month: TaxMonth
): Promise<{ hasFile: boolean; documents: MatchedDocument[] }> {
  const { tx, access } = workspace
  checkPlace(workspace, gstin, month)
  const orgId = access.organisation.id
  const reported = await tx
    .select()
    .from(vendorReports)
    .where(
      and(
        eq(vendorReports.orgId, orgId),
        eq(vendorReports.gstin, gstin),
        eq(vendorReports.period, month)
      )
    )
    .orderBy(vendorReports.vendorName, vendorReports.date, vendorReports.id)
  if (reported.length === 0) return { hasFile: false, documents: [] }

  // A vendor may report late, so their document can be one of our earlier months. Reverse charge
  // is left out: there the vendor charges no tax.
  const booked = await select<Booked>(
    workspace,
    sql`select id, kind, seller ->> 'name' as vendor, seller ->> 'gstin' as "vendorGstin", reference as number,
          date::text as date, tax_period as month, taxable::text as taxable, (cgst + sgst + igst)::text as tax
        from documents where org_id = ${orgId} and status = 'open' and kind in ('bill', 'debitNote')
          and buyer ->> 'gstin' = ${gstin} and seller ->> 'gstin' is not null and tax_period is not null
          and not reverse_charge and cgst + sgst + igst > 0
        order by date, id`,
    ["taxable", "tax"]
  )
  // What another month's file already holds is not missing from this one.
  const elsewhere = new Set(
    (
      await tx
        .select({
          kind: vendorReports.kind,
          vendorGstin: vendorReports.vendorGstin,
          number: vendorReports.number,
        })
        .from(vendorReports)
        .where(
          and(
            eq(vendorReports.orgId, orgId),
            eq(vendorReports.gstin, gstin),
            ne(vendorReports.period, month)
          )
        )
    ).map((report) =>
      keyOf(report.vendorGstin, report.number, report.kind === "creditNote")
    )
  )
  const left = new Map(booked.map((document) => [document.id, document]))
  const byKey = new Map(
    booked
      .filter((document) => document.number !== "")
      .map((document) => [
        keyOf(document.vendorGstin, document.number, document.kind === "debitNote"),
        document,
      ])
  )

  const documents: MatchedDocument[] = reported.map((report) => {
    const isNote = report.kind === "creditNote"
    const says = { taxable: report.taxable, tax: report.cgst + report.sgst + report.igst }
    // Our debit notes carry our own number, so a vendor's credit note is found by its amounts.
    const document =
      byKey.get(keyOf(report.vendorGstin, report.number, isNote)) ??
      (isNote
        ? [...left.values()].find(
            (entry) =>
              entry.kind === "debitNote" &&
              entry.vendorGstin === report.vendorGstin &&
              isClose(entry, says)
          )
        : undefined)
    const found = document && left.delete(document.id) ? document : undefined
    return {
      id: report.id,
      result: !found ? "onlyVendor" : isClose(found, says) ? "same" : "different",
      vendor: report.vendorName || report.vendorGstin,
      number: report.number,
      date: report.date,
      vendorSays: says,
      booksSay: found ? { taxable: found.taxable, tax: found.tax } : null,
      claimable: report.claimable,
      link: found ? `${DOCUMENT_KINDS[found.kind].path}/${found.id}` : null,
    }
  })
  for (const document of left.values()) {
    if (document.month !== month) continue
    const isNote = document.kind === "debitNote"
    if (elsewhere.has(keyOf(document.vendorGstin, document.number, isNote))) continue
    documents.push({
      id: document.id,
      result: "onlyBooks",
      vendor: document.vendor,
      number: document.number,
      date: document.date,
      vendorSays: null,
      booksSay: { taxable: document.taxable, tax: document.tax },
      claimable: false,
      link: `${DOCUMENT_KINDS[document.kind].path}/${document.id}`,
    })
  }
  return { hasFile: true, documents }
}
