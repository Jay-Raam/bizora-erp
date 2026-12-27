import "server-only"
import { sql } from "drizzle-orm"
import { formatMonth, type IsoDate } from "@/shared/dates"
import {
  monthOf,
  nextMonth,
  type FormName,
  type TaxMonth,
} from "@/shared/gst-returns/periods"
import { AppError, databaseCode } from "../../errors"
import type { Workspace } from "../access/workspace"

/** PostgreSQL refuses to touch a month whose return is filed, with this code. */
const MONTH_FILED = "KL007"

async function filedMonths(
  { tx }: Workspace,
  gstin: string,
  form: FormName
): Promise<Set<TaxMonth>> {
  const { rows } = await tx.execute<{ period: string }>(
    sql`select period from gst_months_filed(${gstin}, ${form})`
  )
  return new Set(rows.map((row) => row.period))
}

const filedMessage = (month: TaxMonth, form: FormName) =>
  `The ${form} of ${formatMonth(month)} is already filed.`

/**
 * The month of a sale is always the month of its date. Once that return is filed, no other sale
 * can join it.
 */
export async function salesMonth(
  workspace: Workspace,
  gstin: string | null,
  date: IsoDate
): Promise<TaxMonth | null> {
  if (!gstin) return null
  const month = monthOf(date)
  if ((await filedMonths(workspace, gstin, "GSTR-1")).has(month))
    throw new AppError(
      "CONFLICT",
      `${filedMessage(month, "GSTR-1")} Use a later date.`,
      "date"
    )
  return month
}

/** A bill can come late. Its tax is then claimed in the first month that is not filed yet. */
export async function purchaseMonth(
  workspace: Workspace,
  gstin: string | null,
  date: IsoDate
): Promise<TaxMonth | null> {
  if (!gstin) return null
  const filed = await filedMonths(workspace, gstin, "GSTR-3B")
  let month = monthOf(date)
  while (filed.has(month)) month = nextMonth(month)
  return month
}

export async function isFiled(
  workspace: Workspace,
  gstin: string | null,
  form: FormName,
  month: TaxMonth | null
): Promise<boolean> {
  if (!gstin || !month) return false
  return (await filedMonths(workspace, gstin, form)).has(month)
}

/** For cancelling something that a filed return already holds. */
export async function refuseIfFiled(
  workspace: Workspace,
  gstin: string | null,
  form: FormName,
  month: TaxMonth | null,
  instead: string
) {
  if (!gstin || !month) return
  if ((await filedMonths(workspace, gstin, form)).has(month))
    throw new AppError("CONFLICT", `${filedMessage(month, form)} ${instead}`)
}

/** Someone filed the return in the very moment this was saved. */
export async function whileMonthOpen<Result>(
  work: () => Promise<Result>
): Promise<Result> {
  try {
    return await work()
  } catch (error) {
    if (databaseCode(error) !== MONTH_FILED) throw error
    throw new AppError(
      "CONFLICT",
      "The GST return of this month was just filed. Try again."
    )
  }
}
