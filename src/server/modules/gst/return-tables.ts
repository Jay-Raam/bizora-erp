import { stateName } from "@/shared/india"
import type { ReportTable } from "@/shared/reports/report"
import type { SetOff, TaxAmounts } from "@/shared/gst-returns/set-off"
import { column, listReport, money, row, total } from "../reports/figures"
import type { Gstr1, HsnLine, ReturnDocument } from "./gstr1.rules"
import type { Gstr3b } from "./gstr3b.rules"
import type { InwardDocument } from "./return-data"

/** Shows the returns in the same shape as every report. */

const TAX = [money("Taxable value"), money("IGST"), money("CGST"), money("SGST")]
const taxCells = (line: TaxAmounts & { taxable: number }) => [
  line.taxable,
  line.igst,
  line.cgst,
  line.sgst,
]

function documentTable(
  title: string,
  who: string,
  entries: ReturnDocument[]
): ReportTable {
  const { tables } = listReport(
    title,
    [
      column(who),
      column("GSTIN"),
      column("Number"),
      column("Date", "date"),
      column("Place of supply"),
      column("Rate", "percent"),
      ...TAX,
    ],
    entries.flatMap(({ document, rates }) =>
      rates.map((line) =>
        row(
          [
            document.party,
            document.partyGstin,
            document.number,
            document.date,
            stateName(document.placeOfSupply),
            line.rate,
            ...taxCells(line),
          ],
          document.link
        )
      )
    ),
    [6, 7, 8, 9]
  )
  return tables[0]
}

const hsnTable = (title: string, lines: HsnLine[]) =>
  listReport(
    title,
    [
      column("HSN or SAC"),
      column("Example"),
      column("Unit"),
      column("Quantity", "quantity"),
      column("Rate", "percent"),
      ...TAX,
    ],
    lines.map((line) =>
      row([
        line.hsn || "Missing",
        line.description,
        line.unit,
        line.quantity,
        line.rate,
        ...taxCells(line),
      ])
    ),
    [5, 6, 7, 8]
  ).tables[0]

export function gstr1Tables(parts: Gstr1): ReportTable[] {
  const { b2b, b2cl, b2cs, nil, cdnr, cdnur, exp, hsnB2b, hsnB2c, series } = parts
  return [
    documentTable("4. To businesses with a GSTIN (B2B)", "Customer", b2b),
    documentTable("5. Large sales to other states, no GSTIN (B2CL)", "Customer", b2cl),
    ...(exp.length > 0
      ? [documentTable("6A. Exports without tax", "Customer", exp)]
      : []),
    listReport(
      "7. All other sales without a GSTIN (B2CS)",
      [column("Place of supply"), column("Kind"), column("Rate", "percent"), ...TAX],
      b2cs.map((line) =>
        row([
          stateName(line.placeOfSupply),
          line.interState ? "Other state" : "Same state",
          line.rate,
          ...taxCells(line),
        ])
      ),
      [3, 4, 5, 6]
    ).tables[0],
    listReport(
      "8. Sales without tax",
      [column("Customer"), column("Kind"), money("Amount")],
      nil.map((line) =>
        row([
          line.registered ? "With a GSTIN" : "Without a GSTIN",
          line.interState ? "Other state" : "Same state",
          line.amount,
        ])
      ),
      [2]
    ).tables[0],
    documentTable("9B. Credit notes, with a GSTIN (CDNR)", "Customer", cdnr),
    documentTable("9B. Credit notes, large and no GSTIN (CDNUR)", "Customer", cdnur),
    hsnTable("12. By HSN, customers with a GSTIN", hsnB2b),
    hsnTable("12. By HSN, customers without a GSTIN", hsnB2c),
    listReport(
      "13. Numbers used",
      [
        column("Document"),
        column("From"),
        column("To"),
        column("Used", "count"),
        column("Cancelled", "count"),
        column("Valid", "count"),
      ],
      series.map((line) =>
        row([
          line.what,
          line.from,
          line.to,
          line.count,
          line.cancelled,
          line.count - line.cancelled,
        ])
      ),
      [3, 4, 5]
    ).tables[0],
  ].filter((table) => table.rows.length > 0)
}

const PAID_BY: Record<keyof SetOff["used"], string> = {
  "igst>igst": "IGST credit for IGST",
  "igst>cgst": "IGST credit for CGST",
  "igst>sgst": "IGST credit for SGST",
  "cgst>cgst": "CGST credit for CGST",
  "cgst>igst": "CGST credit for IGST",
  "sgst>sgst": "SGST credit for SGST",
  "sgst>igst": "SGST credit for IGST",
}

export function gstr3bTables(
  parts: Gstr3b,
  books: { output: TaxAmounts; input: TaxAmounts }
): ReportTable[] {
  const { sales, nil, reverseCharge, unregistered, payment } = parts
  const taxes = [money("IGST"), money("CGST"), money("SGST")]
  const three = ({ igst, cgst, sgst }: TaxAmounts) => [igst, cgst, sgst]
  const claimed = {
    igst: parts.otherCredit.igst + parts.reverseChargeCredit.igst,
    cgst: parts.otherCredit.cgst + parts.reverseChargeCredit.cgst,
    sgst: parts.otherCredit.sgst + parts.reverseChargeCredit.sgst,
  }
  const minus = (a: TaxAmounts, b: TaxAmounts) => [
    a.igst - b.igst,
    a.cgst - b.cgst,
    a.sgst - b.sgst,
  ]
  return [
    {
      title: "3.1 Tax to pay",
      columns: [column("What"), ...TAX],
      rows: [
        row(["(a) Sales with tax", ...taxCells(sales)]),
        row(["(b) Exports without tax", parts.zeroRated, 0, null, null]),
        row(["(c) Sales without tax", nil, null, null, null]),
        row(["(d) Purchases under reverse charge", ...taxCells(reverseCharge)]),
      ],
    },
    {
      title: "3.2 Sales to other states without a GSTIN",
      columns: [column("Place of supply"), money("Taxable value"), money("IGST")],
      rows: unregistered.map((line) =>
        row([stateName(line.placeOfSupply), line.taxable, line.igst])
      ),
    },
    {
      title: "4. Tax to claim",
      columns: [column("What"), ...taxes],
      rows: [
        row(["(A)(3) Reverse charge", ...three(parts.reverseChargeCredit)]),
        row(["(A)(5) All other purchases", ...three(parts.otherCredit)]),
        total(["Claimed this month", ...three(claimed)]),
        row(["Left over from last month", ...three(parts.opening)]),
      ],
    },
    {
      title: "6.1 How the tax is paid",
      columns: [column("What"), money("Amount")],
      rows: [
        ...Object.entries(payment.used)
          .filter(([, amount]) => amount > 0)
          .map(([name, amount]) => row([PAID_BY[name as keyof SetOff["used"]], amount])),
      ],
    },
    {
      title: "To pay in money, and credit left",
      columns: [column("What"), ...taxes],
      rows: [
        row(["For sales", ...three(payment.cash)]),
        row(["For reverse charge", ...three(parts.reverseChargeCash)]),
        total([
          "To pay",
          payment.cash.igst + parts.reverseChargeCash.igst,
          payment.cash.cgst + parts.reverseChargeCash.cgst,
          payment.cash.sgst + parts.reverseChargeCash.sgst,
        ]),
        row(["Credit left for next month", ...three(payment.left)]),
      ],
    },
    {
      title: "Compared with the books",
      columns: [column("What"), ...taxes],
      rows: [
        row(["Tax on sales in the books", ...three(books.output)]),
        row(["Difference from this return", ...minus(books.output, sales)]),
        row(["Tax to claim in the books", ...three(books.input)]),
        row(["Difference from this return", ...minus(books.input, claimed)]),
      ],
    },
  ].filter((table) => table.rows.length > 0) as ReportTable[]
}

export const creditTable = (documents: InwardDocument[]): ReportTable =>
  listReport(
    "Purchases behind the tax to claim",
    [
      column("Vendor"),
      column("GSTIN"),
      column("Their number"),
      column("Date", "date"),
      column("Kind"),
      ...TAX,
    ],
    documents.map((document) => {
      const sign = document.kind === "debitNote" ? -1 : 1
      return row(
        [
          document.party,
          document.partyGstin,
          document.number,
          document.date,
          document.reverseCharge
            ? "Reverse charge"
            : { bill: "Bill", debitNote: "Debit note", transfer: "From our branch" }[
                document.kind
              ],
          sign * document.taxable,
          sign * document.igst,
          sign * document.cgst,
          sign * document.sgst,
        ],
        document.link
      )
    }),
    [5, 6, 7, 8]
  ).tables[0]
