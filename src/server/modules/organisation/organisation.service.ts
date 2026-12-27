import "server-only"
import type { Transaction } from "../../db/client"
import { isPlatformAdmin } from "../requests/requests.service"
import { and, eq, isNull, like, ne, sql } from "drizzle-orm"
import { stateName } from "@/shared/india"
import type { Prefixes } from "@/shared/onboarding/setup.schema"
import {
  toSlug,
  type BranchValues,
  type NewOrganisationValues,
} from "@/shared/organisation/organisation.schema"
import { STARTER_ROLES } from "@/shared/permissions"
import {
  branches,
  documents,
  memberships,
  organisations,
  rolePermissions,
  roles,
} from "../../db/schema"
import { AppError, databaseCode, isUniqueViolation, notFound } from "../../errors"
import type { Client, Session } from "../../security/sessions"
import { loadAccess } from "../access/access"
import { asUser, type Workspace } from "../access/workspace"
import { findChanges, recordHistory } from "../history/record"

export type MfaPolicy = (typeof organisations.$inferSelect)["mfaPolicy"]

const BRANCH_LABELS = {
  name: "Name",
  state: "State",
  gstin: "GSTIN",
  address: "Address",
  phone: "Phone",
  contact: "Contact",
}

// ---------- Before an organisation is chosen ----------

export async function listMyOrganisations(session: Session) {
  return asUser(session.userId, async (tx) => {
    const own = await tx
      .select({ slug: organisations.slug })
      .from(memberships)
      .innerJoin(organisations, eq(organisations.id, memberships.orgId))
      .where(eq(memberships.userId, session.userId))
      .orderBy(organisations.name)
    const all = []
    for (const { slug } of own) all.push(await loadAccess(tx, session.userId, slug))
    return all
  })
}

type InviteForMe = {
  id: string
  organisation: string
  role: string
  branch: string | null
  invited_by: string
  expires_at: Date
}

export async function listMyInvites(session: Session): Promise<InviteForMe[]> {
  return asUser(session.userId, async (tx) => {
    return (await tx.execute<InviteForMe>(sql`select * from my_invites()`)).rows
  })
}

/** The database function refuses more than this for one person, with this code. */
const TOO_MANY_ORGANISATIONS = "KL001"

/** The first organisation of somebody is made by approving their request, not from inside the app. */
export async function checkMayCreate(session: Session) {
  if (await isPlatformAdmin(session.userId)) return
  const owns = await asUser(session.userId, (tx) =>
    tx.$count(
      memberships,
      and(eq(memberships.userId, session.userId), eq(memberships.isOwner, true))
    )
  )
  if (owns === 0)
    throw new AppError(
      "NOT_ALLOWED",
      "Send a registration request for your first organisation."
    )
}

/** Call inside a transaction in which app.user_id is this person. Returns the address. */
export async function buildOrganisation(
  tx: Transaction,
  userId: string,
  client: Client,
  { organisation, branch }: NewOrganisationValues
): Promise<string> {
  const orgSlug = toSlug(organisation.name)
  const branchSlug = toSlug(branch.name)
  const { rows } = await tx.execute<{ id: string }>(sql`
    select create_organisation(${organisation.name}, ${organisation.trade}, ${orgSlug},
      ${branch.name}, ${branch.code}, ${branchSlug}, ${branch.stateCode}, ${branch.gstin || null}) as id`)
  await tx.execute(sql`select set_config('app.org_id', ${rows[0].id}, true),
    set_config('app.branch_ids', 'all', true)`)
  await tx
    .update(branches)
    .set({ address: branch.address, phone: branch.phone, contact: branch.contact })
    .where(eq(branches.orgId, rows[0].id))

  if (organisation.profile)
    await tx
      .update(organisations)
      .set({ profile: organisation.profile })
      .where(eq(organisations.id, rows[0].id))

  const [created] = await tx
    .select()
    .from(organisations)
    .where(eq(organisations.id, rows[0].id))
  const added = await tx
    .insert(roles)
    .values(
      STARTER_ROLES.map(({ name, description, requiresMfa }) => ({
        orgId: created.id,
        name,
        description,
        requiresMfa,
      }))
    )
    .returning({ id: roles.id, name: roles.name })
  await tx.insert(rolePermissions).values(
    STARTER_ROLES.flatMap((starter) =>
      starter.permissions.map((permission) => ({
        orgId: created.id,
        roleId: added.find((role) => role.name === starter.name)!.id,
        permission,
      }))
    )
  )
  await tx.execute(sql`select add_starter_accounts(${created.id})`)
  await tx.execute(sql`select add_trade_accounts(${created.id})`)
  await tx.execute(sql`select set_cash_flows(${created.id})`)
  await tx.execute(sql`select add_people_defaults(${created.id})`)
  await tx.execute(sql`select add_pay_defaults(${created.id})`)
  const access = await loadAccess(tx, userId, created.slug)
  await recordHistory(
    { tx, access, client },
    {
      action: "organisation.created",
      entityType: "organisation",
      entityId: created.id,
      label: created.name,
    }
  )
  return created.slug
}

export async function createOrganisation(
  session: Session,
  client: Client,
  values: NewOrganisationValues
): Promise<string> {
  const work = asUser(session.userId, (tx) =>
    buildOrganisation(tx, session.userId, client, values)
  )
  return work.catch((error: unknown) => {
    if (databaseCode(error) !== TOO_MANY_ORGANISATIONS) throw error
    throw new AppError(
      "CONFLICT",
      "You have created 20 organisations, which is the most one person can have."
    )
  })
}

/** Returns the organisation's address. The database checks that the invite is for this person. */
export async function acceptInvite(session: Session, client: Client, inviteId: string) {
  return asUser(session.userId, async (tx) => {
    const { rows } = await tx.execute<{ org_id: string | null }>(
      sql`select accept_invite(${inviteId}) as org_id`
    )
    const orgId = rows[0].org_id
    if (!orgId)
      throw new AppError("NOT_FOUND", "This invite is no longer open. Ask for a new one.")
    const [joined] = await tx
      .select()
      .from(organisations)
      .where(eq(organisations.id, orgId))
    const access = await loadAccess(tx, session.userId, joined.slug)
    await tx.execute(sql`select set_config('app.org_id', ${orgId}, true)`)
    // They may already be in the list of employees, with the email they just proved.
    await tx.execute(sql`select link_employees()`)
    await recordHistory(
      { tx, access, client },
      {
        action: "team.joined",
        entityType: "person",
        entityId: session.userId,
        label: access.user.name,
      }
    )
    return joined.slug
  })
}

// ---------- Settings ----------

export async function updateOrganisation(
  workspace: Workspace,
  values: { name: string; trade: string; mfaPolicy: MfaPolicy }
) {
  const { tx, access } = workspace
  if (values.name !== access.organisation.name) refuseWhenLocked(access, "name")
  await tx
    .update(organisations)
    .set(values)
    .where(eq(organisations.id, access.organisation.id))
  const changes = findChanges(
    { name: "Name", trade: "Trade", mfaPolicy: "Authenticator rule" },
    access.organisation,
    values
  )
  if (changes.length === 0) return
  await recordHistory(workspace, {
    action: "organisation.changed",
    entityType: "organisation",
    entityId: access.organisation.id,
    label: values.name,
    changes,
  })
}

/** These stand on papers and returns, so they are locked once the setup is confirmed. */
export function refuseWhenLocked(access: Workspace["access"], field: string) {
  if (access.organisation.setupLockedAt)
    throw new AppError(
      "CONFLICT",
      "This was locked at setup. Ask the platform admin to unlock it.",
      field
    )
}

const describeBranch = (branch: {
  name: string
  stateCode: string
  gstin: string | null
  address: string
  phone: string
  contact: string
}) => ({
  name: branch.name,
  state: stateName(branch.stateCode),
  gstin: branch.gstin,
  address: branch.address,
  phone: branch.phone,
  contact: branch.contact,
})

export async function addBranch(
  workspace: Workspace,
  values: BranchValues
): Promise<string> {
  const { tx, access } = workspace
  try {
    const [branch] = await tx
      .insert(branches)
      .values({
        ...values,
        gstin: values.gstin || null,
        slug: toSlug(values.name),
        orgId: access.organisation.id,
      })
      .returning()
    await recordHistory(workspace, {
      action: "branch.added",
      entityType: "branch",
      entityId: branch.id,
      label: branch.name,
      branchId: branch.id,
      changes: findChanges(BRANCH_LABELS, {}, describeBranch(branch)),
    })
    return branch.slug
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError(
      "CONFLICT",
      "Another branch already has this name or code.",
      "code"
    )
  }
}

/** The code stays as it is, because it is already printed on documents. */
export async function updateBranch(
  workspace: Workspace,
  id: string,
  values: Omit<BranchValues, "code">
) {
  const { tx } = workspace
  const before = await findBranch(workspace, id)
  if (before.headOffice && before.gstin !== (values.gstin || null))
    refuseWhenLocked(workspace.access, "gstin")
  const after = {
    name: values.name,
    stateCode: values.stateCode,
    gstin: values.gstin || null,
    address: values.address,
    phone: values.phone,
    contact: values.contact,
  }
  await tx.update(branches).set(after).where(eq(branches.id, id))
  const changes = findChanges(
    BRANCH_LABELS,
    describeBranch(before),
    describeBranch(after)
  )
  if (changes.length === 0) return
  await recordHistory(workspace, {
    action: "branch.changed",
    entityType: "branch",
    entityId: id,
    label: values.name,
    branchId: id,
    changes,
  })
}

/** Two branches must never give a document the same number. */
export async function setBranchPrefixes(
  workspace: Workspace,
  id: string,
  prefixes: Prefixes
) {
  const { tx, access } = workspace
  const branch = await findBranch(workspace, id)
  const others = await tx
    .select()
    .from(branches)
    .where(and(eq(branches.orgId, access.organisation.id), ne(branches.id, id)))
  const kinds = [
    { key: "invoice", column: "invoicePrefix", kind: "invoice", label: "Invoice" },
    { key: "po", column: "poPrefix", kind: "purchaseOrder", label: "Purchase order" },
    { key: "bill", column: "billPrefix", kind: "bill", label: "Bill" },
  ] as const
  for (const { key, column, kind } of kinds) {
    const wanted = prefixes[key]
    if (wanted === "" || wanted === branch[column]) continue
    const taken = others.some(
      (other) => other[column] === wanted || other.code === wanted
    )
    // Documents another branch already numbered with it would come again.
    const used = await tx.$count(
      documents,
      and(
        eq(documents.orgId, access.organisation.id),
        eq(documents.kind, kind),
        ne(documents.branchId, id),
        like(documents.number, `${wanted}/%`)
      )
    )
    if (taken || used > 0)
      throw new AppError("CONFLICT", "Another branch uses this prefix.", key)
  }
  const after = {
    invoicePrefix: prefixes.invoice,
    poPrefix: prefixes.po,
    billPrefix: prefixes.bill,
  }
  const changes = findChanges(
    Object.fromEntries(kinds.map(({ column, label }) => [column, `${label} prefix`])),
    branch,
    after
  )
  if (changes.length === 0) return
  await tx.update(branches).set(after).where(eq(branches.id, id))
  await recordHistory(workspace, {
    action: "branch.numbering",
    entityType: "branch",
    entityId: id,
    label: branch.name,
    branchId: id,
    changes,
  })
}

/** Only tidies the menu of this branch. What people may do stays with their roles. */
export async function setBranchMenus(workspace: Workspace, id: string, hidden: string[]) {
  const { tx } = workspace
  const branch = await findBranch(workspace, id)
  const changes = findChanges(
    { menus: "Left out of the menu" },
    { menus: branch.hiddenMenus.join(", ") },
    { menus: hidden.join(", ") }
  )
  if (changes.length === 0) return
  await tx.update(branches).set({ hiddenMenus: hidden }).where(eq(branches.id, id))
  await recordHistory(workspace, {
    action: "branch.menus",
    entityType: "branch",
    entityId: id,
    label: branch.name,
    branchId: id,
    changes,
  })
}

/** Branches with history are closed, never deleted. */
export async function setBranchClosed(workspace: Workspace, id: string, closed: boolean) {
  const { tx } = workspace
  const branch = await findBranch(workspace, id)
  if (branch.headOffice)
    throw new AppError("CONFLICT", "The head office cannot be closed.")
  if ((branch.closedAt !== null) === closed) return
  await tx
    .update(branches)
    .set({ closedAt: closed ? new Date() : null })
    .where(eq(branches.id, id))
  await recordHistory(workspace, {
    action: closed ? "branch.closed" : "branch.reopened",
    entityType: "branch",
    entityId: id,
    label: branch.name,
    branchId: id,
  })
}

export async function findBranch(
  { tx, access }: Workspace,
  id: string,
  onlyOpen = false
) {
  const [branch] = await tx
    .select()
    .from(branches)
    .where(
      and(
        eq(branches.orgId, access.organisation.id),
        eq(branches.id, id),
        onlyOpen ? isNull(branches.closedAt) : undefined
      )
    )
    // Work inside a branch only has to stop it from being closed meanwhile.
    .for(onlyOpen ? "share" : "update")
  if (!branch) throw notFound("The branch")
  return branch
}
