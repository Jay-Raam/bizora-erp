import "server-only"
import { sql, type SQL } from "drizzle-orm"
import type { ApprovalKind, Approver } from "@/shared/approvals/approval.schema"
import { approvalRight } from "@/shared/permissions"
import { todayInIndia } from "@/shared/dates"
import type { Workspace } from "../access/workspace"

export type PersonFound = { id: string; name: string; email: string }

/**
 * People who fit, never including the person who asks. Everyone found has a role in the
 * request's branch. A request about the whole organisation needs a role in every branch.
 */
export async function findApprovers(
  { tx, access }: Workspace,
  /** Whose approval right counts for "anyone who approves here". */
  kind: ApprovalKind,
  approvers: Approver[],
  branchId: string | null,
  requesterId: string
): Promise<PersonFound[]> {
  const inBranch = sql`a.org_id = m.org_id and a.user_id = m.user_id
    and exists (select 1 from roles r where r.id = a.role_id and r.closed_at is null)
    and (a.branch_id is null or a.branch_id = ${branchId}::uuid)`
  const holds = (extra: SQL) =>
    sql`exists (select 1 from role_assignments a where ${inBranch} and ${extra})`

  const matches = approvers.map((approver): SQL => {
    switch (approver.type) {
      case "owner":
        return sql`m.is_owner`
      case "right":
        return sql`(m.is_owner or ${holds(sql`exists (select 1 from role_permissions p
          where p.role_id = a.role_id and p.permission = ${approvalRight(kind)})`)})`
      case "manager":
        return sql`(m.user_id = manager_user_of(${requesterId}) and (m.is_owner or ${holds(sql`true`)}))`
      case "role":
        return holds(sql`a.role_id = ${approver.roleId}`)
      case "person":
        return sql`(m.user_id = ${approver.userId} and (m.is_owner or ${holds(sql`true`)}))`
    }
  })
  const { rows } = await tx.execute<PersonFound>(sql`
    select u.id, u.name, u.email from memberships m join users u on u.id = m.user_id
    where m.org_id = ${access.organisation.id} and m.user_id <> ${requesterId}
      and (${sql.join(matches, sql` or `)})
    order by u.name`)
  return rows
}

/** Everyone the person may decide for today: themselves, and people they stand in for. */
export async function decidesFor({ tx, access }: Workspace): Promise<string[]> {
  const today = todayInIndia()
  const { rows } = await tx.execute<{ id: string }>(sql`
    select user_id as id from stand_ins
    where org_id = ${access.organisation.id} and stand_in_id = ${access.user.id}
      and cancelled_at is null and ${today} between starts_on and ends_on`)
  return [access.user.id, ...rows.map((row) => row.id)]
}

/** People standing in today for any of these people, so they hear about requests too. */
export async function findStandIns(
  { tx, access }: Workspace,
  userIds: string[]
): Promise<PersonFound[]> {
  if (userIds.length === 0) return []
  const { rows } = await tx.execute<PersonFound>(sql`
    select distinct u.id, u.name, u.email from stand_ins s join users u on u.id = s.stand_in_id
    where s.org_id = ${access.organisation.id} and s.cancelled_at is null
      and ${todayInIndia()} between s.starts_on and s.ends_on
      and s.user_id in ${userIds}`)
  return rows
}

export async function findPerson(
  { tx }: Workspace,
  id: string
): Promise<PersonFound | undefined> {
  return (
    await tx.execute<PersonFound>(sql`select id, name, email from users where id = ${id}`)
  ).rows[0]
}
