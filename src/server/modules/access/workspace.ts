import "server-only"
import { inArray, sql, type SQL } from "drizzle-orm"
import type { PgColumn } from "drizzle-orm/pg-core"
import { PERMISSIONS, type Permission } from "@/shared/permissions"
import { appDatabase, type Transaction } from "../../db/client"
import { AppError, notAllowed, notFound } from "../../errors"
import { provedRecently, type Client, type Session } from "../../security/sessions"
import { loadAccess, loadOrganisation, type Access } from "./access"

/** Where the person is working. Leave the branch out for all of their branches. */
export type Place = { organisation: string; branch?: string | null }

/** Everything a service needs: the transaction, who is asking, and the branches in view. */
export type Workspace = {
  tx: Transaction
  access: Access
  client: Client
  /** Branches this action may touch, or "all" for the whole organisation. */
  scope: "all" | string[]
  /** The person entered their password or app code in the last few minutes. */
  proved: boolean
  /** They signed in with an authenticator app or a passkey as well. */
  mfa: boolean
}

/** One right, any one of several, or simply belonging to the organisation. */
export type Needed = Permission | readonly Permission[] | "member"

/**
 * The only door to business data. Checks the organisation, the branch, the second step and
 * the permission, then limits the database transaction to exactly those branches.
 */
export async function inWorkspace<Result>(
  session: Session,
  client: Client,
  place: Place,
  permission: Needed,
  work: (workspace: Workspace) => Promise<Result>
): Promise<Result> {
  return asUser(session.userId, async (tx) => {
    const access = await loadAccess(tx, session.userId, place.organisation)
    if (access.organisation.closedAt && !access.isOwner)
      throw new AppError(
        "NOT_ALLOWED",
        "This organisation is switched off. Its owner can switch it on again."
      )
    if (access.needsMfa && !session.mfaAt) {
      throw new AppError(
        "MFA_REQUIRED",
        "This organisation needs you to use an authenticator app."
      )
    }
    const scope = findScope(access, place.branch, permission)
    await tx.execute(sql`
      select set_config('app.org_id', ${access.organisation.id}, true),
             set_config('app.branch_ids', ${scope === "all" ? "all" : scope.join(",")}, true)`)
    return work({
      tx,
      access,
      client,
      scope,
      proved: provedRecently(session),
      mfa: session.mfaAt !== null,
    })
  })
}

/**
 * For work that runs later for somebody who set it up, with the rights they have at that moment.
 * It reaches one branch.
 */
export async function asPerson<Result>(
  userId: string,
  slug: string,
  branchId: string,
  work: (workspace: Workspace) => Promise<Result>
): Promise<Result> {
  return asUser(userId, async (tx) => {
    const access = await loadAccess(tx, userId, slug)
    await tx.execute(sql`
      select set_config('app.org_id', ${access.organisation.id}, true),
             set_config('app.branch_ids', ${branchId}, true)`)
    const client = { ip: null, userAgent: null }
    return work({ tx, access, client, scope: [branchId], proved: false, mfa: false })
  })
}

/** For actions before an organisation is chosen. Shows only this person's own places. */
export async function asUser<Result>(
  userId: string,
  work: (tx: Transaction) => Promise<Result>
) {
  return appDatabase().transaction(async (tx) => {
    // The last argument keeps the setting inside this transaction, so pooled connections stay clean.
    await tx.execute(sql`select set_config('app.user_id', ${userId}, true),
      set_config('app.org_id', '', true), set_config('app.branch_ids', '', true)`)
    return work(tx)
  })
}

function findScope(
  access: Access,
  branchSlug: string | null | undefined,
  needed: Needed
): "all" | string[] {
  const permissions =
    needed === "member" ? null : typeof needed === "string" ? [needed] : needed
  const everywhere = permissions
    ? permissions.some((permission) => access.canEverywhere(permission))
    : access.coversEveryBranch
  if (permissions?.every((permission) => PERMISSIONS[permission].wholeOrganisation)) {
    if (!everywhere) throw notAllowed()
    return "all"
  }
  const allows = (branchId: string) =>
    permissions === null ||
    permissions.some((permission) => access.can(permission, branchId))

  if (branchSlug) {
    const branch = access.branches.find((entry) => entry.slug === branchSlug)
    if (!branch) throw notFound("The branch")
    if (!allows(branch.id)) throw notAllowed()
    return [branch.id]
  }
  if (everywhere) return "all"
  const allowed = access.branches.filter((branch) => allows(branch.id))
  if (allowed.length === 0) throw notAllowed()
  return allowed.map((branch) => branch.id)
}

/**
 * For the background process, which acts for no person. History then shows "Automatic".
 * From a request only the platform admin reaches it, who belongs to no organisation.
 */
export async function asSystem<Result>(
  organisationId: string,
  work: (workspace: Workspace) => Promise<Result>
): Promise<Result> {
  return appDatabase().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', '', true),
      set_config('app.org_id', ${organisationId}, true), set_config('app.branch_ids', 'all', true)`)
    const access = await loadOrganisation(tx, organisationId)
    const client = { ip: null, userAgent: null }
    return work({ tx, access, client, scope: "all", proved: false, mfa: false })
  })
}

/**
 * Keeps a list to the branches where the person holds this right. Needed where an operation
 * accepts one of several rights, because its workspace then covers the branches of all of them.
 */
export function whereAllowed(
  { access }: Workspace,
  permission: Permission,
  branchId: PgColumn
): SQL | undefined {
  if (access.canEverywhere(permission)) return undefined
  const ids = access.branches
    .filter((branch) => access.can(permission, branch.id))
    .map((branch) => branch.id)
  return ids.length > 0 ? inArray(branchId, ids) : sql`false`
}

/**
 * Limits the rest of the transaction to the branches where this one right holds. PostgreSQL then
 * hides everything else, so a report cannot forget to filter. For operations that accept one of
 * several rights.
 */
export async function narrowTo(
  workspace: Workspace,
  permission: Permission
): Promise<Workspace> {
  const { tx, access, scope } = workspace
  const everywhere = access.canEverywhere(permission)
  if (PERMISSIONS[permission].wholeOrganisation && !everywhere) throw notAllowed()
  const branchIds = access.branches.map((branch) => branch.id)
  const narrowed: Workspace["scope"] = PERMISSIONS[permission].wholeOrganisation
    ? "all"
    : scope === "all" && everywhere
      ? "all"
      : (scope === "all" ? branchIds : scope).filter((id) => access.can(permission, id))
  if (narrowed.length === 0) throw notAllowed()
  await tx.execute(sql`select set_config('app.branch_ids',
    ${narrowed === "all" ? "all" : narrowed.join(",")}, true)`)
  return { ...workspace, scope: narrowed }
}

/** What goods cost is only for people who may see purchases in every branch being shown. */
export function showsCost({ access, scope }: Workspace): boolean {
  if (access.canEverywhere("bill.view")) return true
  return scope !== "all" && scope.every((id) => access.can("bill.view", id))
}
