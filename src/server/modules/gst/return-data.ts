import "server-only"
import { sql } from "drizzle-orm"
import { endOfMonth, startOfMonth, type IsoDate } from "@/shared/dates"
import type { TaxMonth } from "@/shared/gst-returns/periods"
import type { Paise, Thousandths } from "@/shared/money"
import { DOCUMENT_KINDS } from "@/shared/trade/document-kinds"
import type { TransferLine } from "../../db/schema"
import type { Workspace } from "../access/workspace"
import { select } from "../reports/figures"

export type TaxLine = {
  hsn: string
  unit: string
  description: string
  quantity: Thousandths
  /** Hundredths of a percent. */
  rate: number
  taxable: Paise
  cgst: Paise
  sgst: Paise
  igst: Paise
}

export type OutwardDocument = {
  id: string
  /** A transfer to a branch with another GSTIN is a sale for GST. */
  kind: "invoice" | "creditNote" | "transfer"
  number: string
  date: IsoDate
  cancelled: boolean
  party: string
  partyGstin: string | null
  placeOfSupply: string
  interState: boolean
  /** With tax. */
  total: Paise
  /** The invoice a note reduces. */
  source: { number: string; date: IsoDate; total: Paise } | null
  link: string
  lines: TaxLine[]
}

export type InwardDocument = {
  id: string
  kind: "bill" | "debitNote" | "transfer"
  /** The vendor's own number. */
  number: string
  date: IsoDate
  party: string
  partyGstin: string | null
  reverseCharge: boolean
  taxable: Paise
  cgst: Paise
  sgst: Paise
  igst: Paise
  link: string
}

const AMOUNTS = ["taxable", "cgst", "sgst", "igst"] as const

type Transfer = {
  id: string
  number: string
  date: IsoDate
  cancelled: boolean
  party: string
  partyGstin: string | null
  state: string
  partyState: string
  lines: TransferLine[]
}

/** The tax invoices this GSTIN sent to, or received from, branches with another GSTIN. */
function selectTransfers(
  workspace: Workspace,
  side: "sent" | "received",
  gstin: string,
  month: TaxMonth
): Promise<Transfer[]> {
  const isSent = side === "sent"
  return select<Transfer>(
    workspace,
    sql`select t.id, t.number, t.date::text as date, t.status = 'cancelled' as cancelled, t.lines,
          other.name as party, other.gstin as "partyGstin", other.state_code as "partyState", own.state_code as state
        from stock_transfers t
        join branches own on own.id = ${isSent ? sql`t.from_branch_id` : sql`t.to_branch_id`}
        join branches other on other.id = ${isSent ? sql`t.to_branch_id` : sql`t.from_branch_id`}
        where t.org_id = ${workspace.access.organisation.id} and t.is_tax_invoice and own.gstin = ${gstin}
          and ${isSent ? sql`t.tax_period` : sql`t.received_tax_period`} = ${month}
        order by t.number`,
    []
  )
}

/** Everything this GSTIN charged in one month, cancelled numbers too. */
export async function loadOutward(
  workspace: Workspace,
  gstin: string,
  month: TaxMonth
): Promise<OutwardDocument[]> {
  type Row = Omit<OutwardDocument, "lines" | "link" | "source" | "kind"> &
    TaxLine & {
      kind: "invoice" | "creditNote"
      sourceNumber: string | null
      sourceDate: IsoDate | null
      sourceTotal: number | null
    }
  const orgId = workspace.access.organisation.id
  const rows = await select<Row>(
    workspace,
    sql`select d.id, d.kind, d.number, d.date::text as date, d.status = 'cancelled' as cancelled,
          d.buyer ->> 'name' as party, d.buyer ->> 'gstin' as "partyGstin", d.place_of_supply as "placeOfSupply",
          d.seller ->> 'stateCode' <> d.place_of_supply as "interState", d.total::text as total,
          s.number as "sourceNumber", s.date::text as "sourceDate", s.total::text as "sourceTotal",
          l.hsn, l.unit, min(l.description) as description, sum(l.quantity)::text as quantity, l.gst_rate as rate,
          sum(l.taxable)::text as taxable, sum(l.cgst)::text as cgst, sum(l.sgst)::text as sgst, sum(l.igst)::text as igst
        from documents d
        join document_lines l on l.org_id = d.org_id and l.document_id = d.id
        left join documents s on s.org_id = d.org_id and s.id = d.source_id and s.kind = 'invoice'
        where d.org_id = ${orgId} and d.tax_period = ${month} and d.kind in ('invoice', 'creditNote')
          and d.status in ('open', 'cancelled') and d.seller ->> 'gstin' = ${gstin}
        group by d.id, s.id, l.hsn, l.unit, l.gst_rate
        order by d.number, l.hsn, l.gst_rate`,
    ["total", "sourceTotal", "quantity", ...AMOUNTS]
  )
  const documents = new Map<string, OutwardDocument>()
  for (const row of rows) {
    const known = documents.get(row.id)
    const { hsn, unit, description, quantity, rate, taxable, cgst, sgst, igst } = row
    const line = { hsn, unit, description, quantity, rate, taxable, cgst, sgst, igst }
    if (known) {
      known.lines.push(line)
      continue
    }
    documents.set(row.id, {
      id: row.id,
      kind: row.kind,
      number: row.number,
      date: row.date,
      cancelled: row.cancelled,
      party: row.party,
      partyGstin: row.partyGstin,
      placeOfSupply: row.placeOfSupply,
      interState: row.interState,
      total: row.total,
      source: row.sourceNumber
        ? { number: row.sourceNumber, date: row.sourceDate!, total: row.sourceTotal! }
        : null,
      link: `${DOCUMENT_KINDS[row.kind].path}/${row.id}`,
      lines: [line],
    })
  }
  return [...documents.values(), ...(await loadTransfersSent(workspace, gstin, month))]
}

async function loadTransfersSent(
  workspace: Workspace,
  gstin: string,
  month: TaxMonth
): Promise<OutwardDocument[]> {
  const transfers = await selectTransfers(workspace, "sent", gstin, month)
  if (transfers.length === 0) return []
  const items = await select<{ id: string; name: string; hsn: string; unit: string }>(
    workspace,
    sql`select id, name, hsn, unit from items where org_id = ${workspace.access.organisation.id}
        and id in (${sql.join(
          [...new Set(transfers.flatMap((t) => t.lines.map((line) => line.itemId)))].map(
            (id) => sql`${id}::uuid`
          ),
          sql`, `
        )})`,
    []
  )
  const known = new Map(items.map((item) => [item.id, item]))
  return transfers.map(({ lines, state, partyState, ...transfer }) => ({
    ...transfer,
    kind: "transfer",
    placeOfSupply: partyState,
    interState: state !== partyState,
    total: lines.reduce(
      (sum, line) => sum + line.value + line.cgst + line.sgst + line.igst,
      0
    ),
    source: null,
    link: `/stock/transfers/${transfer.id}`,
    lines: lines.map((line) => {
      const item = known.get(line.itemId)!
      return {
        hsn: item.hsn,
        unit: item.unit,
        description: item.name,
        quantity: line.quantity,
        rate: line.gstRate,
        taxable: line.value,
        cgst: line.cgst,
        sgst: line.sgst,
        igst: line.igst,
      }
    }),
  }))
}

/** Everything whose tax this GSTIN claims in one month. Leave the month out for all months. */
export async function loadInward(
  workspace: Workspace,
  gstin: string,
  month: TaxMonth
): Promise<InwardDocument[]> {
  const rows = await select<Omit<InwardDocument, "link">>(
    workspace,
    sql`select d.id, d.kind, coalesce(nullif(d.reference, ''), d.number) as number, d.date::text as date,
          d.seller ->> 'name' as party, d.seller ->> 'gstin' as "partyGstin", d.reverse_charge as "reverseCharge",
          d.taxable::text as taxable, d.cgst::text as cgst, d.sgst::text as sgst, d.igst::text as igst
        from documents d
        where d.org_id = ${workspace.access.organisation.id} and d.tax_period = ${month}
          and d.kind in ('bill', 'debitNote') and d.status = 'open' and d.buyer ->> 'gstin' = ${gstin}
        order by d.date, d.id`,
    [...AMOUNTS]
  )
  const transfers = await selectTransfers(workspace, "received", gstin, month)
  return [
    ...rows.map((row) => ({
      ...row,
      link: `${DOCUMENT_KINDS[row.kind as "bill" | "debitNote"].path}/${row.id}`,
    })),
    ...transfers.map((transfer) => {
      const add = (key: "value" | "cgst" | "sgst" | "igst") =>
        transfer.lines.reduce((sum, line) => sum + line[key], 0)
      return {
        id: transfer.id,
        kind: "transfer" as const,
        number: transfer.number,
        date: transfer.date,
        party: transfer.party,
        partyGstin: transfer.partyGstin,
        reverseCharge: false,
        taxable: add("value"),
        cgst: add("cgst"),
        sgst: add("sgst"),
        igst: add("igst"),
        link: `/stock/transfers/${transfer.id}`,
      }
    }),
  ]
}

/** Tax in the books for the branches of this GSTIN, by the day it was posted. */
export async function loadBookTax(workspace: Workspace, gstin: string, month: TaxMonth) {
  const from = startOfMonth(`${month}-01`)
  const rows = await select<{ key: string; net: number }>(
    workspace,
    sql`select a.system_key as key, sum(l.credit - l.debit)::text as net
        from journal_lines l
        join accounts a on a.id = l.account_id
        join branches b on b.id = l.branch_id
        where l.org_id = ${workspace.access.organisation.id} and b.gstin = ${gstin}
          and l.date between ${from} and ${endOfMonth(from)}
          and a.system_key in ('output_cgst', 'output_sgst', 'output_igst', 'input_cgst', 'input_sgst', 'input_igst')
        group by 1`,
    ["net"]
  )
  const net = (key: string) => rows.find((row) => row.key === key)?.net ?? 0
  return {
    output: {
      igst: net("output_igst"),
      cgst: net("output_cgst"),
      sgst: net("output_sgst"),
    },
    input: {
      igst: -net("input_igst"),
      cgst: -net("input_cgst"),
      sgst: -net("input_sgst"),
    },
  }
}
