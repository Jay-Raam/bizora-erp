import "server-only"
import { and, desc, eq, or, sql } from "drizzle-orm"
import { startOfFinancialYear } from "@/shared/dates"
import { branches, employees, payslips } from "../../db/schema"
import { notFound } from "../../errors"
import {
  contains,
  pageAfter,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import type { Workspace } from "../access/workspace"
import { findProfile, maskProfile, recordView } from "./salaries.service"

export type PayslipSort = "name" | "net"
export const PAYSLIP_VIEWS = ["all", "warnings", "unpaid"] as const
export type PayslipView = (typeof PAYSLIP_VIEWS)[number]

const SORT: Record<PayslipSort, SortColumn> = {
  name: { column: payslips.name, type: "text" },
  net: { column: payslips.net, type: "bigint" },
}

/** The payslips of one payroll. */
export async function listPayslips(
  { tx, access }: Workspace,
  runId: string,
  request: PageRequest<PayslipSort> & { view?: PayslipView | null }
) {
  const page = pageAfter(request, SORT, payslips.id, { field: "name", descending: false })
  const matches = and(
    eq(payslips.orgId, access.organisation.id),
    eq(payslips.runId, runId),
    request.view === "warnings"
      ? sql`jsonb_array_length(${payslips.warnings}) > 0`
      : undefined,
    request.view === "unpaid"
      ? sql`${payslips.paymentId} is null and ${payslips.net} > 0`
      : undefined,
    request.search
      ? or(
          contains(payslips.name, request.search),
          contains(payslips.code, request.search)
        )
      : undefined
  )
  const total = await tx.$count(payslips, matches)
  const rows = await tx
    .select({ slip: payslips, branch: branches.name, sortValue: page.sortValue })
    .from(payslips)
    .innerJoin(branches, eq(branches.id, payslips.branchId))
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return page.finish(
    rows.map(({ slip, branch, sortValue }) => ({ ...slip, branch, sortValue })),
    total
  )
}

/** The finished payslips of one person, the newest first. */
export async function payslipsOf({ tx, access }: Workspace, employeeId: string) {
  return tx
    .select({
      id: payslips.id,
      month: payslips.month,
      gross: payslips.gross,
      net: payslips.net,
      isPaid: sql<boolean>`${payslips.paymentId} is not null or ${payslips.net} = 0`,
    })
    .from(payslips)
    .where(
      and(
        eq(payslips.orgId, access.organisation.id),
        eq(payslips.employeeId, employeeId),
        eq(payslips.finished, true)
      )
    )
    .orderBy(desc(payslips.month))
    .limit(60)
}

/**
 * One payslip with the sums of its financial year. PostgreSQL shows people their own finished
 * ones, and all others only when the caller has opened the door in open-pay.ts.
 */
export async function getPayslip(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const [found] = await tx
    .select({
      slip: payslips,
      branch: branches.name,
      address: branches.address,
      person: {
        id: employees.id,
        name: employees.name,
        code: employees.code,
        branchId: employees.branchId,
        userId: employees.userId,
        joinedOn: employees.joinedOn,
      },
    })
    .from(payslips)
    .innerJoin(employees, eq(employees.id, payslips.employeeId))
    .innerJoin(branches, eq(branches.id, payslips.branchId))
    .where(and(eq(payslips.orgId, access.organisation.id), eq(payslips.id, id)))
  if (!found) throw notFound("The payslip")
  const { slip, branch, address, person } = found
  await recordView(workspace, person)
  const from = startOfFinancialYear(`${slip.month}-01`).slice(0, 7)
  const add = (column: ReturnType<typeof sql>) =>
    sql<number>`coalesce(sum(${column}), 0)::float8`
  const [year] = await tx
    .select({
      gross: add(sql`${payslips.gross}`),
      pf: add(sql`${payslips.pfEmployee}`),
      incomeTax: add(sql`${payslips.incomeTax}`),
      net: add(sql`${payslips.net}`),
    })
    .from(payslips)
    .where(
      and(
        eq(payslips.orgId, access.organisation.id),
        eq(payslips.employeeId, slip.employeeId),
        sql`${payslips.month} >= ${from} and ${payslips.month} <= ${slip.month}`,
        or(eq(payslips.finished, true), eq(payslips.id, slip.id))
      )
    )
  return {
    ...slip,
    // Notes for payroll are not for the person.
    warnings: person.userId === access.user.id ? [] : slip.warnings,
    branch,
    address,
    joinedOn: person.joinedOn,
    profile: maskProfile(await findProfile(workspace, slip.employeeId)),
    year,
  }
}
