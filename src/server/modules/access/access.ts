import "server-only"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import {
  ALL_PERMISSIONS,
  isPermission,
  isSetupRight,
  PERMISSIONS,
  type Permission,
} from "@/shared/permissions"
import type { Transaction } from "../../db/client"
import {
  branches,
  memberships,
  organisationImages,
  organisations,
  roleAssignments,
  rolePermissions,
  roles,
  users,
} from "../../db/schema"
import { notFound } from "../../errors"

export type Branch = typeof branches.$inferSelect
export type Organisation = typeof organisations.$inferSelect & {
  /** Which picture is the logo now. Empty when there is none. */
  logo: string | null
}

type Grant = {
  role: string
  requiresMfa: boolean
  branchId: string | null
  startPage: string
  permissions: Permission[]
}

/** What one person may do in one organisation. Loaded fresh for every request. */
export class Access {
  constructor(
    readonly user: { id: string; name: string; email: string; demo?: boolean },
    readonly organisation: Organisation,
    readonly isOwner: boolean,
    /** Only the branches this person has a role in. */
    readonly branches: Branch[],
    private readonly grants: Grant[]
  ) {}

  /** True when the permission holds in every branch, including ones added later. */
  canEverywhere(permission: Permission): boolean {
    if (!this.isOpen(permission)) return false
    return this.isOwner || this.has(permission, (grant) => grant.branchId === null)
  }

  /** A new organisation opens only its setup until that is finished, also to its owner. */
  private isOpen(permission: Permission): boolean {
    return this.organisation.stage === "done" || isSetupRight(permission)
  }

  /** True for owners and for anyone with a role that covers every branch. */
  get coversEveryBranch(): boolean {
    return this.isOwner || this.grants.some((grant) => grant.branchId === null)
  }

  /** Leave the branch out to ask about the whole organisation. */
  can(permission: Permission, branchId: string | null): boolean {
    return this.isOpen(permission) && this.holds(permission, branchId)
  }

  /** What the person has, whether or not the page is open yet. For giving rights to others. */
  holds(permission: Permission, branchId: string | null): boolean {
    if (this.isOwner || this.has(permission, (grant) => grant.branchId === null))
      return true
    if (branchId === null || PERMISSIONS[permission].wholeOrganisation) return false
    return this.has(permission, (grant) => grant.branchId === branchId)
  }

  /** True when it holds in at least one branch. */
  canSomewhere(permission: Permission): boolean {
    return (
      this.canEverywhere(permission) ||
      this.branches.some((branch) => this.can(permission, branch.id))
    )
  }

  permissionsIn(branchId: string): Permission[] {
    return ALL_PERMISSIONS.filter((permission) => this.can(permission, branchId))
  }

  roleNames(branchId: string | null): string[] {
    if (this.isOwner) return ["Owner"]
    const names = this.grants
      .filter((grant) => grant.branchId === null || grant.branchId === branchId)
      .map((grant) => grant.role)
    return [...new Set(names)]
  }

  /** Where work begins in this branch, as the first role there says. */
  startPageIn(branchId: string): string {
    const own = this.grants.filter(
      (grant) => grant.branchId === null || grant.branchId === branchId
    )
    return own.find((grant) => grant.startPage !== "")?.startPage ?? ""
  }

  get needsMfa(): boolean {
    if (this.organisation.mfaPolicy === "optional") return false
    if (this.organisation.mfaPolicy === "everyone") return true
    return this.isOwner || this.grants.some((grant) => grant.requiresMfa)
  }

  private has(permission: Permission, where: (grant: Grant) => boolean): boolean {
    return this.grants.some(
      (grant) => where(grant) && grant.permissions.includes(permission)
    )
  }
}

/** Before this runs only app.user_id is set, so the database shows just this person's own places. */
const logoOf = and(
  eq(organisationImages.orgId, organisations.id),
  eq(organisationImages.kind, "logo")
)

export async function loadAccess(
  tx: Transaction,
  userId: string,
  slug: string
): Promise<Access> {
  const [found] = await tx
    .select({
      organisation: organisations,
      logo: organisationImages.version,
      isOwner: memberships.isOwner,
      user: { id: users.id, name: users.name, email: users.email, demo: users.demo },
    })
    .from(memberships)
    .innerJoin(organisations, eq(organisations.id, memberships.orgId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .leftJoin(organisationImages, logoOf)
    .where(and(eq(memberships.userId, userId), eq(organisations.slug, slug)))
  if (!found) throw notFound("The organisation")

  const orgId = found.organisation.id
  const [ownBranches, assigned] = [
    await tx
      .select()
      .from(branches)
      .where(eq(branches.orgId, orgId))
      .orderBy(sql`${branches.headOffice} desc`, branches.name),
    await tx
      .select({
        roleId: roles.id,
        role: roles.name,
        requiresMfa: roles.requiresMfa,
        branchId: roleAssignments.branchId,
        startPage: roles.startPage,
      })
      .from(roleAssignments)
      .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
      .where(
        and(
          eq(roleAssignments.orgId, orgId),
          eq(roleAssignments.userId, userId),
          isNull(roles.closedAt)
        )
      ),
  ]
  const permissions = await loadPermissions(
    tx,
    assigned.map((row) => row.roleId)
  )
  const grants = assigned.map(({ roleId, ...grant }) => ({
    ...grant,
    permissions: permissions.get(roleId) ?? [],
  }))
  const organisation = { ...found.organisation, logo: found.logo }
  // PostgreSQL shows the branches of every role, also of one that is switched off.
  const inReach = ownBranches.filter(
    (branch) =>
      found.isOwner ||
      grants.some((grant) => grant.branchId === null || grant.branchId === branch.id)
  )
  return new Access(found.user, organisation, found.isOwner, inReach, grants)
}

/** The same, for work that no person asked for. It has no rights of its own. */
export async function loadOrganisation(tx: Transaction, orgId: string): Promise<Access> {
  const [found] = await tx
    .select({ organisation: organisations, logo: organisationImages.version })
    .from(organisations)
    .leftJoin(organisationImages, logoOf)
    .where(eq(organisations.id, orgId))
  const all = await tx.select().from(branches).where(eq(branches.orgId, orgId))
  return new Access(
    { id: "", name: "Automatic", email: "" },
    { ...found.organisation, logo: found.logo },
    false,
    all,
    []
  )
}

export async function loadPermissions(tx: Transaction, roleIds: string[]) {
  const byRole = new Map<string, Permission[]>()
  if (roleIds.length === 0) return byRole
  const rows = await tx
    .select()
    .from(rolePermissions)
    .where(inArray(rolePermissions.roleId, roleIds))
  for (const { roleId, permission } of rows) {
    // A permission removed from the code may still be in the database. It gives nothing.
    if (isPermission(permission))
      byRole.set(roleId, [...(byRole.get(roleId) ?? []), permission])
  }
  return byRole
}
