import "server-only"
import { and, eq, or, sql } from "drizzle-orm"
import type { RoleValues } from "@/shared/organisation/role.schema"
import type { Permission } from "@/shared/permissions"
import { PERMISSIONS } from "@/shared/permissions"
import {
  branches,
  invites,
  memberships,
  roleAssignments,
  rolePermissions,
  roles,
  users,
} from "../../db/schema"
import { AppError, isUniqueViolation, notAllowed, notFound } from "../../errors"
import { contains, countRows, pageAfter, type PageRequest } from "../../graphql/pages"
import { loadPermissions, type Access } from "../access/access"
import type { Workspace } from "../access/workspace"
import { findChanges, recordHistory } from "../history/record"

/** Nobody may hand out, change or take away a right they do not have themselves in that place. */
export function checkMayGive(
  access: Access,
  permissions: Permission[],
  branchId: string | null
) {
  const missing = permissions.filter((permission) => !access.holds(permission, branchId))
  if (missing.length === 0) return
  const labels = missing
    .slice(0, 3)
    .map((permission) => PERMISSIONS[permission].label.toLowerCase())
  throw new AppError(
    "NOT_ALLOWED",
    `You cannot do this, because you do not have the right to: ${labels.join(", ")}.`
  )
}

export async function listRoles({ tx, access }: Workspace) {
  const rows = await tx
    .select({
      id: roles.id,
      name: roles.name,
      description: roles.description,
      requiresMfa: roles.requiresMfa,
      startPage: roles.startPage,
      active: sql<boolean>`${roles.closedAt} is null`,
      people: sql<number>`(select count(distinct a.user_id)::int from ${roleAssignments} a where a.role_id = ${roles}.id)`,
    })
    .from(roles)
    .where(eq(roles.orgId, access.organisation.id))
    .orderBy(roles.name)
  const permissions = await loadPermissions(
    tx,
    rows.map((role) => role.id)
  )
  return rows.map((role) => ({ ...role, permissions: permissions.get(role.id) ?? [] }))
}

export type RoleSort = "name"
const SORT = { name: { column: roles.name, type: "text" } } as const

/** The list on the roles page: searched, sorted and paged here. */
export async function listRolePage(
  { tx, access }: Workspace,
  request: PageRequest<RoleSort>
) {
  const page = pageAfter(request, SORT, roles.id, { field: "name", descending: false })
  const filter = and(
    eq(roles.orgId, access.organisation.id),
    request.search
      ? or(
          contains(roles.name, request.search),
          contains(roles.description, request.search)
        )
      : undefined
  )
  const total = await countRows(tx, roles, filter)
  const rows = await tx
    .select({
      id: roles.id,
      name: roles.name,
      description: roles.description,
      requiresMfa: roles.requiresMfa,
      startPage: roles.startPage,
      active: sql<boolean>`${roles.closedAt} is null`,
      people: sql<number>`(select count(distinct a.user_id)::int from ${roleAssignments} a where a.role_id = ${roles}.id)`,
      sortValue: page.sortValue,
    })
    .from(roles)
    .where(and(filter, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  const permissions = await loadPermissions(
    tx,
    rows.map((role) => role.id)
  )
  return page.finish(
    rows.map((role) => ({ ...role, permissions: permissions.get(role.id) ?? [] })),
    total
  )
}

export async function findRole({ tx, access }: Workspace, id: string) {
  const [role] = await tx
    .select()
    .from(roles)
    .where(and(eq(roles.orgId, access.organisation.id), eq(roles.id, id)))
    .for("share")
  if (!role) throw notFound("The role")
  return { ...role, permissions: (await loadPermissions(tx, [id])).get(id) ?? [] }
}

const LABELS = {
  name: "Name",
  description: "Description",
  mfa: "Needs authenticator app",
  startPage: "First page",
  permissions: "Rights",
}

const describeRole = (role: RoleValues) => ({
  name: role.name,
  description: role.description,
  mfa: role.requiresMfa ? "Yes" : "No",
  startPage: role.startPage || "Home",
  permissions: role.permissions
    .map((permission) => PERMISSIONS[permission].label)
    .sort()
    .join("; "),
})

/** Leave the id out to create a role. */
export async function saveRole(
  workspace: Workspace,
  id: string | null,
  values: RoleValues
) {
  const { tx, access } = workspace
  if (!access.canEverywhere(id ? "role.edit" : "role.add")) throw notAllowed()
  const before = id ? await findRole(workspace, id) : null
  checkMayGive(access, [...values.permissions, ...(before?.permissions ?? [])], null)

  const { name, description, requiresMfa, startPage } = values
  try {
    const [role] = before
      ? await tx
          .update(roles)
          .set({ name, description, requiresMfa, startPage })
          .where(eq(roles.id, before.id))
          .returning()
      : await tx
          .insert(roles)
          .values({
            orgId: access.organisation.id,
            name,
            description,
            requiresMfa,
            startPage,
          })
          .returning()

    await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, role.id))
    if (values.permissions.length > 0) {
      await tx.insert(rolePermissions).values(
        [...new Set(values.permissions)].map((permission) => ({
          orgId: access.organisation.id,
          roleId: role.id,
          permission,
        }))
      )
    }
    const changes = findChanges(
      LABELS,
      before ? describeRole(before) : {},
      describeRole(values)
    )
    if (changes.length > 0) {
      await recordHistory(workspace, {
        action: before ? "role.changed" : "role.created",
        entityType: "role",
        entityId: role.id,
        label: role.name,
        changes,
      })
    }
    return role.id
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError("CONFLICT", "Another role already has this name.", "name")
  }
}

export type RolePerson = {
  id: string
  name: string
  email: string
  branch: string | null
  since: Date
}

/** Who has the role, once for each branch. */
export async function listRolePeople(
  { tx, access }: Workspace,
  roleId: string
): Promise<RolePerson[]> {
  return tx
    .select({
      id: roleAssignments.id,
      name: users.name,
      email: users.email,
      branch: branches.name,
      since: roleAssignments.createdAt,
    })
    .from(roleAssignments)
    .innerJoin(
      memberships,
      and(
        eq(memberships.orgId, roleAssignments.orgId),
        eq(memberships.userId, roleAssignments.userId)
      )
    )
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(branches, eq(branches.id, roleAssignments.branchId))
    .where(
      and(
        eq(roleAssignments.orgId, access.organisation.id),
        eq(roleAssignments.roleId, roleId)
      )
    )
    .orderBy(users.name, branches.name)
    .limit(500)
}

export async function setRoleActive(workspace: Workspace, id: string, active: boolean) {
  const { tx, access } = workspace
  const role = await findRole(workspace, id)
  checkMayGive(access, role.permissions, null)
  if ((role.closedAt === null) === active) return
  await tx
    .update(roles)
    .set({ closedAt: active ? null : new Date() })
    .where(eq(roles.id, id))
  await recordHistory(workspace, {
    action: active ? "role.on" : "role.off",
    entityType: "role",
    entityId: id,
    label: role.name,
  })
}

export async function deleteRole(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const role = await findRole(workspace, id)
  checkMayGive(access, role.permissions, null)
  const inUse =
    (await tx.$count(roleAssignments, eq(roleAssignments.roleId, id))) +
    (await tx.$count(invites, eq(invites.roleId, id)))
  if (inUse > 0) {
    throw new AppError(
      "CONFLICT",
      "This role has been given to people or used in invites, so it has to stay."
    )
  }
  await tx.delete(roles).where(eq(roles.id, id))
  await recordHistory(workspace, {
    action: "role.deleted",
    entityType: "role",
    entityId: id,
    label: role.name,
    changes: findChanges(LABELS, describeRole(role), {}),
  })
}
