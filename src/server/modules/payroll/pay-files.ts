import { toCsv } from "@/shared/csv"
import type { Paise } from "@/shared/money"

/** The text of files for the bank and the government portals. No database here. */

export type PfRow = {
  uan: string
  name: string
  gross: Paise
  pfWages: Paise
  pensionWages: Paise
  insuranceWages: Paise
  pfEmployee: Paise
  pension: Paise
  pfEmployer: Paise
  unpaidHalves: number
}

const rupees = (amount: Paise) => Math.round(amount / 100)

/**
 * One line for each member, in the layout the PF portal is known to read: UAN, name, wages,
 * PF, pension and insurance wages, the three contributions, days without pay, refunds.
 */
export function pfFile(rows: PfRow[]): string {
  return rows
    .map((row) =>
      [
        row.uan,
        // Nothing in a name may look like the mark between two fields.
        row.name
          .toUpperCase()
          .replace(/[^A-Z .]/g, " ")
          .replace(/\s+/g, " ")
          .trim(),
        rupees(row.gross),
        rupees(row.pfWages),
        rupees(row.pensionWages),
        rupees(row.insuranceWages),
        rupees(row.pfEmployee),
        rupees(row.pension),
        rupees(row.pfEmployer),
        Math.floor(row.unpaidHalves / 2),
        0,
      ].join("#~#")
    )
    .join("\r\n")
}

export type EsiRow = {
  esiNumber: string
  name: string
  paidHalves: number
  esiWages: Paise
  lastDay: string | null
}

export const esiFile = (rows: EsiRow[]): string =>
  toCsv(
    [
      "IP Number",
      "IP Name",
      "No of Days for which wages paid/payable during the month",
      "Total Monthly Wages",
      "Reason Code for Zero workings days",
      "Last Working Day",
    ],
    rows.map((row) => [
      row.esiNumber,
      row.name,
      Math.ceil(row.paidHalves / 2),
      rupees(row.esiWages),
      row.paidHalves === 0 ? 1 : 0,
      row.lastDay ? row.lastDay.split("-").reverse().join("/") : "",
    ])
  )

export type BankRow = {
  name: string
  accountNumber: string
  ifsc: string
  net: Paise
  reference: string
}

export const bankFile = (rows: BankRow[]): string =>
  toCsv(
    ["Name", "Account number", "IFSC", "Amount", "Reference"],
    rows.map((row) => [
      row.name,
      row.accountNumber,
      row.ifsc,
      (row.net / 100).toFixed(2),
      row.reference,
    ])
  )
