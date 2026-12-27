import "server-only"
import { and, eq, sql } from "drizzle-orm"
import { todayInIndia } from "@/shared/dates"
import { appDatabase } from "../../db/client"
import { employees, memberships } from "../../db/schema"
import { logger } from "../../logger"
import { asSystem, type Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"
import { giveLeaveDue } from "../leave/balances.service"

/** Gives leave when a month or year begins, and ends the access of people who have left. */
export async function doDailyWork(): Promise<void> {
  const { rows } = await appDatabase().execute<{ org_id: string }>(
    sql`select org_id from organisations_with_employees()`
  )
  for (const { org_id } of rows) {
    // One organisation with a problem must not hold up the others.
    try {
      await asSystem(org_id, async (workspace) => {
        await giveLeaveDue(workspace)
        await endAccessOfLeavers(workspace)
      })
    } catch (error) {
      logger.error({ err: error, organisationId: org_id }, "Daily work was not done")
    }
  }
}

/** Every request reads the person's roles anew, so this works at once. Owners are left alone. */
export async function endAccessOfLeavers(workspace: Workspace) {
  const { tx, access } = workspace
  const orgId = access.organisation.id
  const leavers = await tx
    .select({
      id: employees.id,
      name: employees.name,
      code: employees.code,
      branchId: employees.branchId,
      userId: memberships.userId,
    })
    .from(employees)
    .innerJoin(
      memberships,
      and(
        eq(memberships.orgId, employees.orgId),
        eq(memberships.userId, employees.userId)
      )
    )
    .where(
      and(
        eq(employees.orgId, orgId),
        eq(memberships.isOwner, false),
        sql`${employees.lastDay} < ${todayInIndia()}`
      )
    )
  for (const leaver of leavers) {
    await tx
      .delete(memberships)
      .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, leaver.userId)))
    await recordHistory(workspace, {
      action: "employee.accessEnded",
      entityType: "employee",
      entityId: leaver.id,
      label: `${leaver.name} (${leaver.code})`,
      branchId: leaver.branchId,
    })
  }
}
