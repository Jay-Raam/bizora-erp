import { z } from "zod"

/** What a scanner reads and a label can carry: letters, digits and signs, without spaces. */
export const barcodeSchema = z
  .string()
  .trim()
  .max(30, "Use 30 characters at most.")
  .regex(/^([!-~]{4,})?$/, "Use 4 or more letters or digits, without spaces.")

/** The last digit of the numbers on goods in shops. It catches a digit that is wrong. */
export function checkDigit(digits: string): number {
  const total = [...digits]
    .toReversed()
    .reduce((sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 3 : 1), 0)
  return (10 - (total % 10)) % 10
}

export const isEan13 = (code: string) =>
  /^\d{13}$/.test(code) && checkDigit(code.slice(0, 12)) === Number(code[12])

/** For goods without one. Numbers from 2 on are free for each shop to use for itself. */
export function ownBarcode(random: () => number = Math.random): string {
  const digits = `2${Array.from({ length: 11 }, () => Math.floor(random() * 10)).join("")}`
  return `${digits}${checkDigit(digits)}`
}

/** Some scanners leave the first 0 away, and others add it. Both mean the same goods. */
export function sameBarcodes(code: string): string[] {
  if (/^0\d{12}$/.test(code)) return [code, code.slice(1)]
  if (/^\d{12}$/.test(code)) return [code, `0${code}`]
  return [code]
}

// ---------- Drawing ----------

const LEFT = [
  "0001101",
  "0011001",
  "0010011",
  "0111101",
  "0100011",
  "0110001",
  "0101111",
  "0111011",
  "0110111",
  "0001011",
]
const invert = (bits: string) =>
  [...bits].map((bit) => (bit === "1" ? "0" : "1")).join("")
const mirror = (bits: string) => [...bits].toReversed().join("")
/** Which of the six left digits are written the other way. That tells the first digit. */
const FIRST = [
  "AAAAAA",
  "AABABB",
  "AABBAB",
  "AABBBA",
  "ABAABB",
  "ABBAAB",
  "ABBBAA",
  "ABABAB",
  "ABABBA",
  "ABBABA",
]

function ean13(code: string): string {
  const digits = [...code].map(Number)
  const left = digits.slice(1, 7).map((digit, index) => {
    const bits = LEFT[digit]
    return FIRST[digits[0]][index] === "A" ? bits : mirror(invert(bits))
  })
  const right = digits.slice(7).map((digit) => invert(LEFT[digit]))
  return `101${left.join("")}01010${right.join("")}101`
}

/** Widths of bars and gaps in turn, for each value of Code 128. */
const CODE_128 =
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112".split(
    " "
  )
const START_B = 104
const STOP = 106

export function code128Values(code: string): number[] {
  const values = [...code].map((letter) => letter.charCodeAt(0) - 32)
  const check =
    values.reduce((sum, value, index) => sum + value * (index + 1), START_B) % 103
  return [START_B, ...values, check, STOP]
}

const code128 = (code: string) =>
  code128Values(code)
    .map((value) =>
      [...CODE_128[value]]
        .map((width, index) => (index % 2 === 0 ? "1" : "0").repeat(Number(width)))
        .join("")
    )
    .join("")

/** The thinnest parts from left to right: "1" is black. */
export const barsOf = (code: string): string =>
  isEan13(code) ? ean13(code) : code128(code)

// ---------- Labels ----------

export const LABEL_PAPERS = ["sheet", "roll"] as const
export type LabelPaper = (typeof LABEL_PAPERS)[number]
export const LABEL_PAPER_NAMES: Record<LabelPaper, string> = {
  sheet: "A4 sheet with 24 labels",
  roll: "Label printer, 50 × 25 mm",
}
export const MOST_LABELS = 240

export const labelsSchema = z.object({
  organisation: z.string().min(1).max(100),
  branch: z.string().min(1).max(100).nullable(),
  itemId: z.uuid(),
  count: z
    .number("Enter how many.")
    .int("Enter a whole number.")
    .min(1, "1 or more.")
    .max(MOST_LABELS, `${MOST_LABELS} at most.`),
  paper: z.enum(LABEL_PAPERS),
  withPrice: z.boolean(),
})
export type LabelValues = z.infer<typeof labelsSchema>
