"use no memo"
import "server-only"
import { Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer"
import type { DocumentSettings } from "@/shared/documents/document-settings.schema"
import { howToPay } from "@/shared/documents/paper-sharing"
import { formatCell, isNumber, type ReportTable } from "@/shared/reports/report"
import type { Picture } from "../modules/branding/images.service"
import { FONTS } from "./render"
import { tonesOf } from "./trade-document"

/** What one customer bought, paid and still owes in some days, to send to them. */
export type StatementPaper = {
  from: string
  customer: { name: string; address: string; gstin: string | null }
  days: string
  /** What they owe at the end, already as text. */
  closing: string
  table: ReportTable
  shortened: boolean
  settings: DocumentSettings
  logo: Picture | null
}

const GRAY = "#5a5a5a"
const SIDE = 36
/** Date, what, number, reference, charged, paid, balance. */
const WIDTHS = ["13%", "17%", "15%", "13%", "14%", "14%", "14%"]
const s = StyleSheet.create({
  page: { fontFamily: FONTS, fontSize: 8.5, color: "#111111", paddingBottom: 54 },
  /** Not on the page itself: the PDF library then leaves out the page number. */
  content: { fontSize: 8.5, lineHeight: 1.45 },
  between: { flexDirection: "row", justifyContent: "space-between", gap: 24 },
  bold: { fontWeight: 600 },
  gray: { color: GRAY },
  band: { paddingHorizontal: SIDE, paddingVertical: 22, color: "#ffffff" },
  body: { paddingHorizontal: SIDE },
  row: {
    flexDirection: "row",
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderBottomWidth: 0.75,
    borderBottomColor: "#d9d9d9",
  },
  foot: {
    position: "absolute",
    left: SIDE,
    right: SIDE,
    bottom: 20,
    fontSize: 7.5,
    color: GRAY,
    textAlign: "right",
  },
})

export function StatementPage(paper: StatementPaper) {
  const { table, settings, logo, customer } = paper
  const tones = tonesOf(settings.color, true)
  const pay = howToPay(settings.payment)
  const cellOf = (index: number) => ({
    width: WIDTHS[index],
    paddingRight: 6,
    textAlign: isNumber(table.columns[index].type)
      ? ("right" as const)
      : ("left" as const),
  })
  const scale = logo ? Math.min(130 / logo.width, 42 / logo.height) : 1
  return (
    <Page size="A4" style={s.page}>
      <View style={s.content}>
        <View
          fixed
          render={({ pageNumber }) =>
            pageNumber > 1 ? <View style={{ height: 30 }} /> : null
          }
        />
        <View
          style={[
            s.band,
            s.between,
            { backgroundColor: tones.dark, alignItems: "center" },
          ]}
        >
          <View style={{ gap: 10, alignItems: "flex-start" }}>
            {logo && (
              <View style={{ backgroundColor: "#ffffff", padding: 6, borderRadius: 4 }}>
                {/* On paper, where nobody can read an "alt" text. */}
                {/* eslint-disable-next-line jsx-a11y/alt-text */}
                <Image
                  src={{ data: logo.content, format: "png" }}
                  style={{ width: logo.width * scale, height: logo.height * scale }}
                />
              </View>
            )}
            <Text style={{ fontSize: 24, lineHeight: 1.2 }}>Statement</Text>
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <Text style={[s.bold, { fontSize: 11, lineHeight: 1.5 }]}>{paper.from}</Text>
            <Text>{paper.days}</Text>
          </View>
        </View>
        <View style={[s.body, s.between, { paddingVertical: 16 }]}>
          <View style={{ width: 280 }}>
            <Text style={s.gray}>Statement for</Text>
            <Text style={[s.bold, { fontSize: 12, lineHeight: 1.5 }]}>
              {customer.name}
            </Text>
            {customer.address !== "" && <Text>{customer.address}</Text>}
            {customer.gstin && <Text>GSTIN {customer.gstin}</Text>}
          </View>
          <View style={{ alignItems: "flex-end" }}>
            <Text style={s.gray}>Balance at the end</Text>
            <Text style={[s.bold, { fontSize: 16, lineHeight: 1.5 }]}>
              {paper.closing}
            </Text>
          </View>
        </View>
        <View style={s.body}>
          <View fixed style={[s.row, s.bold, { backgroundColor: tones.middle }]}>
            {table.columns.map((column, index) => (
              <Text key={column.label} style={cellOf(index)}>
                {column.label === "They owe" ? "Balance" : column.label}
              </Text>
            ))}
          </View>
          {table.rows.map((row, rowIndex) => (
            <View
              key={rowIndex}
              wrap={false}
              style={[
                s.row,
                row.kind === "total" ? { ...s.bold, backgroundColor: tones.light } : {},
              ]}
            >
              {row.cells.map((cell, index) => (
                <Text key={index} style={cellOf(index)}>
                  {formatCell(cell, table.columns[index].type)}
                </Text>
              ))}
            </View>
          ))}
          {paper.shortened && (
            <Text style={[s.gray, { marginTop: 8 }]}>
              There is more than fits here. Ask us for a shorter time.
            </Text>
          )}
          {pay.length > 0 && (
            <View wrap={false} style={{ marginTop: 18 }}>
              <Text style={s.bold}>How to pay</Text>
              {pay.map((line) => (
                <Text key={line}>{line}</Text>
              ))}
            </View>
          )}
        </View>
      </View>
      <Text
        fixed
        style={s.foot}
        render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
      />
    </Page>
  )
}
