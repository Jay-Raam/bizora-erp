import "server-only"
import { and, desc, eq, isNull, sql } from "drizzle-orm"
import { formatMonth, type IsoDate } from "@/shared/dates"
import { attendanceMonths } from "../../db/schema"
import { AppError, databaseCode } from "../../errors"
import type { Workspace } from "../access/workspace"

/** PostgreSQL refuses to touch a closed month of attendance, with this code. */
const MONTH_CLOSED = "KL008"

export async function findClosing({ tx, access }: Workspace, month: string) {
  const [closing] = await tx
    .select()
    .from(attendanceMonths)
    .where(
      and(
        eq(attendanceMonths.orgId, access.organisation.id),
        eq(attendanceMonths.month, month),
        isNull(attendanceMonths.reopenedAt)
      )
    )
  return closing ?? null
}

export async function lastClosedMonth({ tx, access }: Workspace): Promise<string | null> {
  const [last] = await tx
    .select({ month: attendanceMonths.month })
    .from(attendanceMonths)
    .where(
      and(
        eq(attendanceMonths.orgId, access.organisation.id),
        isNull(attendanceMonths.reopenedAt)
      )
    )
    .orderBy(desc(attendanceMonths.month))
    .limit(1)
  return last?.month ?? null
}

/** For dates that would change days which are already closed, such as a first or last day. */
export async function refuseClosedMonth(
  workspace: Workspace,
  date: IsoDate,
  field: string
) {
  const last = await lastClosedMonth(workspace)
  if (last && date.slice(0, 7) <= last)
    throw new AppError(
      "CONFLICT",
      `The attendance of ${formatMonth(last)} is closed. Use a later date.`,
      field
    )
  // Shares the lock of the month, in case somebody is closing it right now.
  await whileMonthOpen(() =>
    workspace.tx.execute(
      sql`select check_attendance_open(${workspace.access.organisation.id}, ${date}::date)`
    )
  )
}

export async function whileMonthOpen<Result>(
  work: () => Promise<Result>
): Promise<Result> {
  try {
    return await work()
  } catch (error) {
    if (databaseCode(error) !== MONTH_CLOSED) throw error
    throw new AppError(
      "CONFLICT",
      "The attendance of this month is closed. HR can open it again."
    )
  }
}
