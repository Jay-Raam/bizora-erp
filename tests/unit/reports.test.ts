import { describe, expect, it } from "vitest"
import {
  addMonths,
  endOfMonth,
  formatMonth,
  periodBefore,
  yearBefore,
} from "@/shared/dates"
import { dueDate, lastMonthToClaim, nextMonth } from "@/shared/gst-returns/periods"
import { setOff } from "@/shared/gst-returns/set-off"
import { readVendorReportFile, sameNumberKey } from "@/shared/gst-returns/vendor-report"
import { formatCell, reportToCsv } from "@/shared/reports/report"
import { gstr1File } from "@/server/modules/gst/gstr1.file"
import { buildGstr1, totalsOf } from "@/server/modules/gst/gstr1.rules"
import { buildGstr3b } from "@/server/modules/gst/gstr3b.rules"
import type { InwardDocument, OutwardDocument } from "@/server/modules/gst/return-data"

describe("periods", () => {
  it("moves by months and keeps to the last day", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28")
    expect(addMonths("2026-01-15", -1)).toBe("2025-12-15")
    expect(addMonths("2026-12-01", 13)).toBe("2028-01-01")
    expect(endOfMonth("2028-02-10")).toBe("2028-02-29")
    expect(formatMonth("2026-12")).toBe("December 2026")
  })
  it("compares whole months with whole months, and days with days", () => {
    expect(periodBefore({ from: "2026-12-01", to: "2026-12-31" })).toEqual({
      from: "2026-11-01",
      to: "2026-11-30",
    })
    expect(periodBefore({ from: "2026-10-01", to: "2026-12-31" })).toEqual({
      from: "2026-07-01",
      to: "2026-09-30",
    })
    expect(periodBefore({ from: "2026-12-10", to: "2026-12-14" })).toEqual({
      from: "2026-12-05",
      to: "2026-12-09",
    })
    expect(yearBefore({ from: "2028-02-01", to: "2028-02-29" })).toEqual({
      from: "2027-02-01",
      to: "2027-02-28",
    })
  })
  it("knows when returns are due and until when tax can be claimed", () => {
    expect(nextMonth("2026-12")).toBe("2027-01")
    expect(dueDate("GSTR-1", "2026-12")).toBe("2027-01-11")
    expect(dueDate("GSTR-3B", "2026-12")).toBe("2027-01-20")
    expect(lastMonthToClaim("2026-03-31")).toBe("2026-11")
    expect(lastMonthToClaim("2026-04-01")).toBe("2027-11")
  })
})

describe("files", () => {
  const columns = [
    { label: "What", type: "text" as const },
    { label: "Amount", type: "money" as const },
    { label: "Quantity", type: "quantity" as const },
  ]
  it("writes plain numbers, and never a formula", () => {
    const rows = [{ kind: "row" as const, link: null, cells: ["=1+1", -12_345, 1500] }]
    expect(reportToCsv([{ title: "One", columns, rows }])).toBe(
      "What,Amount,Quantity\r\n'=1+1,-123.45,1.5"
    )
  })
  it("puts several tables under their titles", () => {
    const table = { title: "4. B2B, all", columns, rows: [] }
    expect(reportToCsv([table, table]).match(/"4\. B2B, all"/g)).toHaveLength(2)
  })
  it("shows nothing for an empty cell, but zero as zero", () => {
    expect(formatCell(null, "money")).toBe("")
    expect(formatCell(0, "money")).toBe("₹0.00")
    expect(formatCell(1800, "percent")).toBe("18%")
  })
  it("writes a date as one, and the word of the last line as it is", () => {
    expect(formatCell("2027-01-02", "date")).toBe("2 Jan 2027")
    expect(formatCell("Total", "date")).toBe("Total")
  })
})

describe("paying tax with credit", () => {
  const tax = (igst: number, cgst: number, sgst: number) => ({ igst, cgst, sgst })

  it("uses IGST credit first, and where the least money is saved otherwise", () => {
    // SGST has no credit of its own, so the IGST credit goes there and nothing is paid in money.
    const { cash, left } = setOff(tax(100, 50, 50), tax(150, 50, 0))
    expect(cash).toEqual(tax(0, 0, 0))
    expect(left).toEqual(tax(0, 0, 0))
  })
  it("uses all IGST credit before CGST or SGST credit pays IGST", () => {
    const { used, cash, left } = setOff(tax(100, 0, 0), tax(30, 40, 50))
    expect(used).toMatchObject({ "igst>igst": 30, "cgst>igst": 40, "sgst>igst": 30 })
    expect(cash).toEqual(tax(0, 0, 0))
    expect(left).toEqual(tax(0, 0, 20))
  })
  it("never pays SGST with CGST credit", () => {
    const { cash, left } = setOff(tax(0, 10, 100), tax(0, 90, 0))
    expect(cash).toEqual(tax(0, 0, 100))
    expect(left).toEqual(tax(0, 80, 0))
  })
  it("neither loses nor makes money, whatever the amounts", () => {
    let seed = 11
    const random = () => (seed = (seed * 16_807) % 2_147_483_647) % 1000
    const add = ({ igst, cgst, sgst }: ReturnType<typeof tax>) => igst + cgst + sgst
    for (let round = 0; round < 500; round++) {
      const [owed, credit] = [
        tax(random(), random(), random()),
        tax(random(), random(), random()),
      ]
      const { used, cash, left } = setOff(owed, credit)
      const paid = Object.values(used).reduce((sum, amount) => sum + amount, 0)
      expect(add(owed) - paid).toBe(add(cash))
      expect(add(credit) - paid).toBe(add(left))
      expect(
        Math.min(...Object.values(cash), ...Object.values(left))
      ).toBeGreaterThanOrEqual(0)
      // IGST credit is only ever left over when no tax is left to pay.
      if (left.igst > 0) expect(add(cash)).toBe(0)
    }
  })
})

let count = 0
function sale(
  more: Partial<OutwardDocument>,
  rate = 500,
  taxable = 1_000_000
): OutwardDocument {
  count++
  const interState = more.interState ?? false
  const tax = (taxable * rate) / 10_000
  return {
    id: String(count),
    kind: "invoice",
    number: `CHN/2627/${String(count).padStart(4, "0")}`,
    date: "2026-12-05",
    cancelled: false,
    party: "Someone",
    partyGstin: null,
    placeOfSupply: interState ? "32" : "33",
    interState,
    total: taxable + tax,
    source: null,
    link: "",
    lines: [
      {
        hsn: "5208",
        unit: "pcs",
        description: "Saree",
        quantity: 1000,
        rate,
        taxable,
        cgst: interState ? 0 : tax / 2,
        sgst: interState ? 0 : tax / 2,
        igst: interState ? tax : 0,
      },
    ],
    ...more,
  }
}
const GSTIN = "33BBBBB1111B1ZK"

describe("GSTR-1", () => {
  it("puts each sale into its table", () => {
    const large = sale({ interState: true, date: "2026-12-05" }, 500, 1_00_000_00)
    const parts = buildGstr1([
      sale({ partyGstin: GSTIN }),
      large,
      sale({ interState: true }),
      sale({}),
      sale({}, 0),
      sale({ kind: "creditNote", number: "CHN/2627/C0001", partyGstin: GSTIN }),
      sale({ kind: "creditNote", number: "CHN/2627/C0002" }, 500, 400_000),
      sale({
        kind: "creditNote",
        number: "CHN/2627/C0003",
        interState: true,
        source: { number: large.number, date: large.date, total: large.total },
      }),
      sale({ cancelled: true }),
    ])
    expect(parts.b2b).toHaveLength(1)
    expect(parts.b2cl).toHaveLength(1)
    expect(parts.cdnr).toHaveLength(1)
    // The note is small, but follows its large invoice.
    expect(parts.cdnur.map((entry) => entry.document.number)).toEqual(["CHN/2627/C0003"])
    expect(parts.b2cs).toMatchObject([
      { placeOfSupply: "32", taxable: 1_000_000 },
      { placeOfSupply: "33", taxable: 600_000 },
    ])
    expect(parts.nil).toEqual([
      { registered: false, interState: false, amount: 1_000_000 },
    ])
    expect(parts.series).toMatchObject([
      { what: "Invoices", count: 6, cancelled: 1 },
      { what: "Credit notes", from: "CHN/2627/C0001", to: "CHN/2627/C0003", missing: 0 },
    ])
  })
  it("uses the older limit for older sales", () => {
    const parts = (date: string) =>
      buildGstr1([sale({ interState: true, date }, 500, 2_00_000_00)])
    expect(parts("2024-07-31").b2cl).toHaveLength(0)
    expect(parts("2024-08-01").b2cl).toHaveLength(1)
  })
  it("adds up the same by table and by HSN", () => {
    const parts = buildGstr1([
      sale({ partyGstin: GSTIN }),
      sale({ interState: true }, 1800),
      sale({ kind: "creditNote", number: "CHN/2627/C0009" }, 500, 300_000),
    ])
    const byHsn = [...parts.hsnB2b, ...parts.hsnB2c]
    const add = (key: "taxable" | "igst" | "cgst") =>
      byHsn.reduce((sum, line) => sum + line[key], 0)
    expect(totalsOf(parts)).toMatchObject({
      taxable: add("taxable"),
      igst: add("igst"),
      cgst: add("cgst"),
    })
  })
  it("writes the file for the portal", () => {
    const first = sale({ partyGstin: GSTIN, number: "CHN/2627/0007" })
    const file = JSON.parse(gstr1File("33AAAAA0000A1Z9", "2026-12", buildGstr1([first])))
    expect(file).toMatchObject({
      gstin: "33AAAAA0000A1Z9",
      fp: "122026",
      b2b: [
        {
          ctin: GSTIN,
          inv: [
            {
              inum: "CHN/2627/0007",
              idt: "05-12-2026",
              val: 10_500,
              pos: "33",
              rchrg: "N",
              inv_typ: "R",
              itms: [{ num: 1, itm_det: { rt: 5, txval: 10_000, camt: 250, samt: 250 } }],
            },
          ],
        },
      ],
      hsn: { hsn_b2b: [{ hsn_sc: "5208", uqc: "PCS", qty: 1, rt: 5 }], hsn_b2c: [] },
      doc_issue: {
        doc_det: [{ doc_num: 1, docs: [{ totnum: 1, cancel: 0, net_issue: 1 }] }],
      },
    })
    expect(file.b2cs).toBeUndefined()
  })
})

describe("GSTR-3B", () => {
  const bill = (more: Partial<InwardDocument>): InwardDocument => ({
    id: "b",
    kind: "bill",
    number: "1",
    date: "2026-12-01",
    party: "Mill",
    partyGstin: GSTIN,
    reverseCharge: false,
    taxable: 1000,
    cgst: 25,
    sgst: 25,
    igst: 0,
    link: "",
    ...more,
  })
  const none = { igst: 0, cgst: 0, sgst: 0 }

  it("pays reverse charge in money, and claims it as credit", () => {
    const parts = buildGstr3b(buildGstr1([]), [bill({ reverseCharge: true })], none)
    expect(parts.reverseChargeCash).toEqual({ igst: 0, cgst: 25, sgst: 25 })
    expect(parts.payment.left).toEqual({ igst: 0, cgst: 25, sgst: 25 })
  })
  it("takes debit notes off the credit, and keeps what is left from last month", () => {
    const parts = buildGstr3b(
      buildGstr1([]),
      [bill({}), bill({ kind: "debitNote", taxable: 400, cgst: 10, sgst: 10 })],
      { igst: 5, cgst: 0, sgst: 0 }
    )
    expect(parts.otherCredit).toEqual({ igst: 0, cgst: 15, sgst: 15 })
    expect(parts.payment.left).toEqual({ igst: 5, cgst: 15, sgst: 15 })
  })
  it("owes tax when more was given back than bought", () => {
    const parts = buildGstr3b(buildGstr1([]), [bill({ kind: "debitNote" })], none)
    expect(parts.payment.cash).toEqual({ igst: 0, cgst: 25, sgst: 25 })
  })
})

describe("the file of what vendors reported", () => {
  const file = (docdata: object) =>
    JSON.stringify({ data: { gstin: "33AAAAA0000A1Z9", rtnprd: "122026", docdata } })

  it("reads invoices and notes, with amounts on the document or on its lines", () => {
    const read = readVendorReportFile(
      file({
        b2b: [
          {
            ctin: GSTIN,
            trdnm: "Erode Mills",
            inv: [
              {
                inum: "A-1",
                dt: "03-12-2026",
                txval: 1000.5,
                cgst: 25.01,
                sgst: 25.01,
                itcavl: "Y",
              },
              {
                inum: "A-2",
                dt: "04-12-2026",
                itcavl: "N",
                items: [
                  { txval: 10, igst: 1 },
                  { txval: 5, igst: 0.5 },
                ],
              },
            ],
          },
        ],
        cdnr: [
          {
            ctin: GSTIN,
            trdnm: "Erode Mills",
            nt: [{ ntnum: "C1", typ: "C", dt: "05-12-2026", txval: 1 }],
          },
        ],
      })
    )
    expect(read).toMatchObject({ gstin: "33AAAAA0000A1Z9", month: "2026-12" })
    expect(read.reports).toMatchObject([
      {
        kind: "invoice",
        number: "A-1",
        date: "2026-12-03",
        taxable: 100_050,
        cgst: 2501,
        igst: 0,
        claimable: true,
      },
      { number: "A-2", taxable: 1500, igst: 150, claimable: false },
      { kind: "creditNote", number: "C1", taxable: 100 },
    ])
  })
  it("says what is wrong with another file", () => {
    expect(() => readVendorReportFile("PK")).toThrow(/not a GSTR-2B JSON/)
    expect(() => readVendorReportFile("{}")).toThrow(/not a GSTR-2B\./)
    expect(() =>
      readVendorReportFile(
        file({ b2b: [{ ctin: "bad", inv: [{ inum: "9", dt: "01-12-2026" }] }] })
      )
    ).toThrow(/Document 9/)
  })
  it("sees through different ways to write a number", () => {
    expect(sameNumberKey("INV/0042-A")).toBe(sameNumberKey("inv 42a"))
    expect(sameNumberKey("1/11")).not.toBe(sameNumberKey("11/1"))
    expect(sameNumberKey("INV-100")).not.toBe(sameNumberKey("INV-10"))
  })
})
