/**
 * Money is a whole number of paise, so totals are always exact.
 * Rates and discounts are basis points: 1800 means 18%.
 */
export type Paise = number
export type BasisPoints = number

const BASIS_POINTS = 10_000n

/** Divides and rounds half away from zero, the usual rule on Indian invoices. */
function divideRounded(value: bigint, divisor: bigint): bigint {
  const half = divisor / 2n
  return value >= 0n ? (value + half) / divisor : (value - half) / divisor
}

export function toPaise(rupees: number): Paise {
  return Math.round(rupees * 100)
}

/** Quantities are whole thousandths: 12.375 metres is 12375. */
export type Thousandths = number

export function multiplyByQuantity(rate: Paise, quantity: Thousandths): Paise {
  return Number(divideRounded(BigInt(rate) * BigInt(quantity), 1000n))
}

/** A share of an amount, such as the cost of 3 out of 10 pieces. Rounded once, at the end. */
export function shareOf(amount: Paise, part: number, whole: number): Paise {
  return Number(divideRounded(BigInt(amount) * BigInt(part), BigInt(whole)))
}

export function percentOf(amount: Paise, rate: BasisPoints): Paise {
  return Number(divideRounded(BigInt(amount) * BigInt(rate), BASIS_POINTS))
}

export function sum(amounts: Paise[]): Paise {
  return amounts.reduce((total, amount) => total + amount, 0)
}

const rupeeFormat = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
})

export function formatMoney(amount: Paise): string {
  return rupeeFormat.format(amount / 100)
}

/** Keeps the number and its unit on one line. */
const NO_BREAK_SPACE = "\u00a0"

/** Short form for headlines and charts: ₹12.4 L, ₹1.2 Cr. */
export function formatMoneyShort(amount: Paise): string {
  const sign = amount < 0 ? "-" : ""
  const rupees = Math.abs(amount) / 100
  if (rupees >= 1_00_00_000)
    return `${sign}₹${trim(rupees / 1_00_00_000)}${NO_BREAK_SPACE}Cr`
  if (rupees >= 1_00_000) return `${sign}₹${trim(rupees / 1_00_000)}${NO_BREAK_SPACE}L`
  if (rupees >= 1_000) return `${sign}₹${trim(rupees / 1_000)}${NO_BREAK_SPACE}K`
  return `${sign}₹${Math.round(rupees)}`
}

function trim(value: number): string {
  return value.toFixed(1).replace(/\.0$/, "")
}

/** The most one amount can be: ₹99,99,99,99,999.99. Far below where numbers stop being exact. */
export const MAX_AMOUNT: Paise = 99_99_99_99_999_99

/**
 * Reads "1,00,000.50" as exact paise, without going through a decimal number.
 * Returns null when it is not an amount.
 */
export function parseRupees(text: string): Paise | null {
  const match = /^(\d{1,13})(?:\.(\d{1,2}))?$/.exec(text.replace(/[,\s₹]/g, ""))
  if (!match) return null
  const paise = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"))
  return paise <= MAX_AMOUNT ? paise : null
}

/** The amount as it is typed into a form: "100000.50", or empty for nothing. */
export function toRupeesText(amount: Paise): string {
  return amount === 0 ? "" : (amount / 100).toFixed(2)
}

const MAX_QUANTITY: Thousandths = 9_999_999_999

/** Reads "12.375" as exact thousandths. Returns null when it is not a quantity. */
export function parseQuantity(text: string): Thousandths | null {
  const match = /^(\d{1,7})(?:\.(\d{1,3}))?$/.exec(text.replace(/[,\s]/g, ""))
  if (!match) return null
  const quantity = Number(match[1]) * 1000 + Number((match[2] ?? "").padEnd(3, "0"))
  return quantity <= MAX_QUANTITY ? quantity : null
}

/** 12375 becomes "12.375", and 5000 becomes "5". */
export function formatQuantity(quantity: Thousandths): string {
  return String(quantity / 1000)
}

const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
]
const TENS = [
  "",
  "",
  "Twenty",
  "Thirty",
  "Forty",
  "Fifty",
  "Sixty",
  "Seventy",
  "Eighty",
  "Ninety",
]

function numberInWords(value: number): string {
  const parts: [number, string][] = [
    [1_00_00_000, "Crore"],
    [1_00_000, "Lakh"],
    [1_000, "Thousand"],
    [100, "Hundred"],
  ]
  for (const [size, name] of parts) {
    if (value >= size) {
      return `${numberInWords(Math.floor(value / size))} ${name} ${numberInWords(value % size)}`.trim()
    }
  }
  if (value < 20) return ONES[value]
  return `${TENS[Math.floor(value / 10)]} ${ONES[value % 10]}`.trim()
}

/** "One Lakh Rupees and Fifty Paise Only", as printed on Indian invoices. */
export function amountInWords(amount: Paise): string {
  const rupees = Math.floor(amount / 100)
  const paise = amount % 100
  const words = [
    ...(rupees > 0 || paise === 0 ? [`${numberInWords(rupees) || "Zero"} Rupees`] : []),
    ...(paise > 0 ? [`${numberInWords(paise)} Paise`] : []),
  ]
  return `${words.join(" and ")} Only`
}
