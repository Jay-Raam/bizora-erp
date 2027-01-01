"use no memo"
import "server-only"
import { Page, Path, StyleSheet, Svg, Text, View } from "@react-pdf/renderer"
import { barsOf, type LabelPaper } from "@/shared/trade/barcode"
import { FONTS } from "./render"

export type Label = { name: string; code: string; price: string | null }

/** Points, 72 in an inch. */
const MM = 72 / 25.4
const PAPERS = {
  // Three times 70 mm and eight times 37.125 mm fill an A4 page exactly.
  sheet: { size: "A4" as const, width: 70 * MM, height: 37.125 * MM, perPage: 24 },
  roll: {
    size: [50 * MM, 25 * MM] as [number, number],
    width: 50 * MM,
    height: 25 * MM,
    perPage: 1,
  },
}
/** A scanner needs white on both sides, ten of the thinnest bars wide. */
const QUIET = 10

const s = StyleSheet.create({
  page: { fontFamily: FONTS, color: "#000000", flexDirection: "row", flexWrap: "wrap" },
  label: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  name: { fontWeight: 600, maxLines: 1, textOverflow: "ellipsis", textAlign: "center" },
})

/** Each black part as one rectangle, all in one shape, so that a full page stays small. */
function shapeOf(bars: string): string {
  const parts = []
  for (const { 0: black, index } of bars.matchAll(/1+/g))
    parts.push(`M${QUIET + index} 0h${black.length}v1h-${black.length}z`)
  return parts.join("")
}

/** The same label as many times as asked. */
export function LabelPages({
  label,
  count,
  paper,
}: {
  label: Label
  count: number
  paper: LabelPaper
}) {
  const { size, width, height, perPage } = PAPERS[paper]
  const bars = barsOf(label.code)
  const shape = shapeOf(bars)
  const isSmall = paper === "roll"
  const inner = width - 4 * MM
  const pages = Math.ceil(count / perPage)
  return (
    <>
      {Array.from({ length: pages }, (_, page) => (
        <Page key={page} size={size} style={s.page}>
          {Array.from({ length: Math.min(perPage, count - page * perPage) }, (_, one) => (
            <View key={one} style={[s.label, { width, height }]} wrap={false}>
              <Text style={[s.name, { width: inner, fontSize: isSmall ? 7 : 8.5 }]}>
                {label.name}
              </Text>
              <Svg
                width={inner}
                height={height * 0.42}
                viewBox={`0 0 ${bars.length + 2 * QUIET} 1`}
                preserveAspectRatio="none"
                style={{ marginVertical: 2 }}
              >
                <Path d={shape} fill="#000000" />
              </Svg>
              <Text style={{ fontSize: isSmall ? 6.5 : 8 }}>{label.code}</Text>
              {label.price && (
                <Text style={{ fontSize: isSmall ? 7 : 8.5, fontWeight: 600 }}>
                  {label.price}
                </Text>
              )}
            </View>
          ))}
        </Page>
      ))}
    </>
  )
}
