import { addMonths, formatMonth, startOfFinancialYear, type IsoDate } from "../dates"

/** A month of GST returns, such as "2026-12". */
export type TaxMonth = string

export const monthOf = (date: IsoDate): TaxMonth => date.slice(0, 7)
export const nextMonth = (month: TaxMonth): TaxMonth =>
  addMonths(`${month}-01`, 1).slice(0, 7)
export const isTaxMonth = (text: string) => /^20\d\d-(0[1-9]|1[0-2])$/.test(text)

/** For businesses that file every month. Those who file each quarter have other days. */
const DUE_DAY = { "GSTR-1": "11", "GSTR-3B": "20" } as const
export type FormName = keyof typeof DUE_DAY

export const dueDate = (form: FormName, month: TaxMonth): IsoDate =>
  `${nextMonth(month)}-${DUE_DAY[form]}`

/** The three months of the quarter this month is in, such as October to December. */
export function quarterOf(month: TaxMonth): TaxMonth[] {
  const number = Number(month.slice(5))
  const first = `${month.slice(0, 4)}-${String(number - ((number - 1) % 3)).padStart(2, "0")}`
  return [first, nextMonth(first), nextMonth(nextMonth(first))]
}

/** How a return is named: its month, or its quarter for those who file quarterly. */
export const periodLabel = (month: TaxMonth, quarterly: boolean): string =>
  quarterly
    ? `${formatMonth(quarterOf(month)[0]).split(" ")[0]} to ${formatMonth(quarterOf(month)[2])}`
    : formatMonth(month)

/** These states file the quarterly GSTR-3B by the 22nd, the others by the 24th. */
const EARLY_STATES = [
  "22",
  "23",
  "24",
  "26",
  "27",
  "29",
  "30",
  "31",
  "32",
  "33",
  "34",
  "35",
  "36",
  "37",
]

/** For a quarter, given by its last month. */
export const quarterDueDate = (
  form: FormName,
  month: TaxMonth,
  stateCode: string
): IsoDate =>
  `${nextMonth(month)}-${form === "GSTR-1" ? "13" : EARLY_STATES.includes(stateCode) ? "22" : "24"}`

/** Tax on a purchase can be claimed until 30 November after its financial year. */
export const lastMonthToClaim = (purchase: IsoDate): TaxMonth =>
  `${Number(startOfFinancialYear(purchase).slice(0, 4)) + 1}-11`
