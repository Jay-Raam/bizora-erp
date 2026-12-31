import "server-only"
import { and, desc, eq, exists, gt, inArray, isNull, or, sql } from "drizzle-orm"
import {
  branches,
  invites,
  memberships,
  roleAssignments,
  roles,
  users,
} from "../../db/schema"
import { AppError, isUniqueViolation, notFound } from "../../errors"
import {
  contains,
  pageAfter,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import { limitRate } from "../../security/rate-limit"
import { loadPermissions } from "../access/access"
import { refuseDemo } from "../access/demo"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"
import { queueCompanyEmails } from "../mail/company-email"
import { findBranch } from "../organisation/organisation.service"
import { checkMayGive, findRole } from "../roles/roles.service"

const INVITE_LASTS = 7 * 24 * 60 * 60_000

export type TeamSort = "name" | "email"

const SORT: Record<TeamSort, SortColumn> = {
  name: { column: users.name, type: "text" },
  email: { column: users.email, type: "text" },
}

export async function listTeam(
  { tx, access, scope }: Workspace,
  request: PageRequest<TeamSort>
) {
  const page = pageAfter(request, SORT, users.id, { field: "name", descending: false })
  const hasRoleInView = exists(
    tx
      .select({ one: sql`1` })
      .from(roleAssignments)
      .where(
        and(
          eq(roleAssignments.orgId, memberships.orgId),
          eq(roleAssignments.userId, memberships.userId)
        )
      )
  )
  const inView = and(
    eq(memberships.orgId, access.organisation.id),
    scope === "all" ? undefined : or(eq(memberships.isOwner, true), hasRoleInView),
    request.search
      ? or(contains(users.name, request.search), contains(users.email, request.search))
      : undefined
  )
  const [{ total }] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(inView)
  const people = await tx
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      isOwner: memberships.isOwner,
      joinedAt: memberships.createdAt,
      sortValue: page.sortValue,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(inView, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)

  const assigned = await loadAssignments(
    tx,
    access.organisation.id,
    people.map((person) => person.id)
  )
  return page.finish(
    people.map((person) => ({
      ...person,
      roles: assigned.filter((assignment) => assignment.userId === person.id),
    })),
    total
  )
}

async function loadAssignments(tx: Workspace["tx"], orgId: string, userIds: string[]) {
  if (userIds.length === 0) return []
  return tx
    .select({
      id: roleAssignments.id,
      userId: roleAssignments.userId,
      role: roles.name,
      branch: branches.name,
      everyBranch: sql<boolean>`${roleAssignments.branchId} is null`,
    })
    .from(roleAssignments)
    .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
    .leftJoin(branches, eq(branches.id, roleAssignments.branchId))
    .where(
      and(eq(roleAssignments.orgId, orgId), inArray(roleAssignments.userId, userIds))
    )
    .orderBy(roles.name, branches.name)
}

// ---------- Invites ----------

export async function invitePerson(
  workspace: Workspace,
  values: { email: string; roleId: string; branchId: string | null }
) {
  const { tx, access } = workspace
  refuseDemo(access.user, "invite people")
  await limitRate("inviteUser", access.user.id)
  const { role, branch } = await checkMayAssign(
    workspace,
    "team.add",
    values.roleId,
    values.branchId
  )

  const orgId = access.organisation.id
  const alreadyIn = await tx
    .select({ id: users.id })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.orgId, orgId), eq(users.email, values.email)))
  if (alreadyIn.length > 0) {
    throw new AppError(
      "CONFLICT",
      "This person is already in the team. Give them a role instead.",
      "email"
    )
  }
  await cancelExpiredInvites(workspace, values.email)

  try {
    await tx.insert(invites).values({
      ...values,
      orgId,
      invitedBy: access.user.id,
      expiresAt: new Date(Date.now() + INVITE_LASTS),
    })
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError("CONFLICT", "This person already has an open invite.", "email")
  }
  await queueCompanyEmails(workspace, [
    {
      kind: "invite",
      to: values.email,
      organisation: access.organisation.name,
      role: role.name,
      invitedBy: access.user.name,
    },
  ])
  await recordHistory(workspace, {
    action: "team.invited",
    entityType: "invite",
    label: values.email,
    branchId: values.branchId,
    changes: [
      { field: "Role", before: null, after: describeRole(role.name, branch?.name) },
    ],
  })
}

async function cancelExpiredInvites({ tx, access }: Workspace, email: string) {
  await tx
    .update(invites)
    .set({ cancelledAt: sql`now()` })
    .where(
      and(
        eq(invites.orgId, access.organisation.id),
        eq(invites.email, email),
        isNull(invites.acceptedAt),
        isNull(invites.cancelledAt),
        sql`${invites.expiresAt} <= now()`
      )
    )
}

export async function listOpenInvites({ tx, access }: Workspace) {
  return tx
    .select({
      id: invites.id,
      email: invites.email,
      role: roles.name,
      branch: branches.name,
      expiresAt: invites.expiresAt,
    })
    .from(invites)
    .innerJoin(roles, eq(roles.id, invites.roleId))
    .leftJoin(branches, eq(branches.id, invites.branchId))
    .where(
      and(
        eq(invites.orgId, access.organisation.id),
        isNull(invites.acceptedAt),
        isNull(invites.cancelledAt),
        gt(invites.expiresAt, sql`now()`)
      )
    )
    .orderBy(desc(invites.id))
    .limit(100)
}

export async function cancelInvite(workspace: Workspace, id: string) {
  const [invite] = await workspace.tx
    .update(invites)
    .set({ cancelledAt: sql`now()` })
    .where(
      and(
        eq(invites.orgId, workspace.access.organisation.id),
        eq(invites.id, id),
        isNull(invites.acceptedAt),
        isNull(invites.cancelledAt)
      )
    )
    .returning()
  if (!invite) throw notFound("The invite")
  await recordHistory(workspace, {
    action: "team.inviteCancelled",
    entityType: "invite",
    entityId: id,
    label: invite.email,
    branchId: invite.branchId,
  })
}

// ---------- Roles of people ----------

export async function giveRole(
  workspace: Workspace,
  values: { userId: string; roleId: string; branchId: string | null }
) {
  const { tx, access } = workspace
  const person = await findPerson(workspace, values.userId)
  const { role, branch } = await checkMayAssign(
    workspace,
    "team.edit",
    values.roleId,
    values.branchId
  )
  const added = await tx
    .insert(roleAssignments)
    .values({ ...values, orgId: access.organisation.id })
    .onConflictDoNothing()
    .returning({ id: roleAssignments.id })
  if (added.length === 0)
    throw new AppError("CONFLICT", `${person.name} already has this role here.`)
  await recordHistory(workspace, {
    action: "team.roleGiven",
    entityType: "person",
    entityId: person.id,
    label: person.name,
    branchId: values.branchId,
    changes: [
      { field: "Role", before: null, after: describeRole(role.name, branch?.name) },
    ],
  })
}

export async function takeRole(workspace: Workspace, assignmentId: string) {
  const { tx, access } = workspace
  const [assignment] = await tx
    .select()
    .from(roleAssignments)
    .where(
      and(
        eq(roleAssignments.orgId, access.organisation.id),
        eq(roleAssignments.id, assignmentId)
      )
    )
  if (!assignment) throw notFound("The role")
  const person = await findPerson(workspace, assignment.userId)
  const { role, branch } = await checkMayAssign(
    workspace,
    "team.edit",
    assignment.roleId,
    assignment.branchId
  )
  await tx.delete(roleAssignments).where(eq(roleAssignments.id, assignmentId))
  await recordHistory(workspace, {
    action: "team.roleTaken",
    entityType: "person",
    entityId: person.id,
    label: person.name,
    branchId: assignment.branchId,
    changes: [
      { field: "Role", before: describeRole(role.name, branch?.name), after: null },
    ],
  })
}

export async function removePerson(workspace: Workspace, userId: string) {
  const { tx, access } = workspace
  const person = await findPerson(workspace, userId)
  const orgId = access.organisation.id
  const held = await tx
    .select()
    .from(roleAssignments)
    .where(and(eq(roleAssignments.orgId, orgId), eq(roleAssignments.userId, userId)))
  if (!access.can("team.delete", null)) {
    throw new AppError(
      "NOT_ALLOWED",
      "Only someone who manages the whole organisation can remove a person. You can take away roles in your branch."
    )
  }
  const permissions = await loadPermissions(
    tx,
    held.map((assignment) => assignment.roleId)
  )
  for (const { roleId, branchId } of held)
    checkMayGive(access, permissions.get(roleId) ?? [], branchId)

  await tx
    .delete(memberships)
    .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)))
  await recordHistory(workspace, {
    action: "team.removed",
    entityType: "person",
    entityId: person.id,
    label: person.name,
  })
}

/** Finds a team member whose roles may be changed: not yourself, and not an owner. */
async function findPerson({ tx, access }: Workspace, userId: string) {
  if (userId === access.user.id) {
    throw new AppError(
      "NOT_ALLOWED",
      "You cannot change your own roles. Ask another admin."
    )
  }
  const [person] = await tx
    .select({ id: users.id, name: users.name, isOwner: memberships.isOwner })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(eq(memberships.orgId, access.organisation.id), eq(memberships.userId, userId))
    )
  if (!person) throw notFound("The person")
  if (person.isOwner)
    throw new AppError("NOT_ALLOWED", "An owner's access cannot be changed here.")
  return person
}

async function checkMayAssign(
  workspace: Workspace,
  right: "team.add" | "team.edit",
  roleId: string,
  branchId: string | null
) {
  const role = await findRole(workspace, roleId)
  const branch = branchId ? await findBranch(workspace, branchId) : null
  checkMayGive(workspace.access, [right, ...role.permissions], branchId)
  return { role, branch }
}

const describeRole = (role: string, branch: string | undefined) =>
  `${role}, ${branch ?? "all branches"}`
