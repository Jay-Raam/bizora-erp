import "server-only"
import { cache } from "react"
import { notFound, redirect } from "next/navigation"
import type { WorkspaceBranch, WorkspaceData } from "@/features/workspace/workspace-data"
import { stateName } from "@/shared/india"
import { ALL_PERMISSIONS } from "@/shared/permissions"
import { AppError } from "../errors"
import type { Access } from "../modules/access/access"
import { inWorkspace } from "../modules/access/workspace"
import {
  checkMayCreate,
  listMyInvites,
  listMyOrganisations,
} from "../modules/organisation/organisation.service"
import { isPlatformAdmin, myRequest } from "../modules/requests/requests.service"
import { profileOf } from "../modules/organisation/profile.service"
import { getClient, requireSession } from "./session"
import type { Session } from "../security/sessions"

const describeOrganisation = ({ organisation }: Access) => ({
  stage: organisation.stage,
  slug: organisation.slug,
  name: organisation.name,
  trade: organisation.trade,
  logo: organisation.logo,
})

export async function canCreateOrganisation(session: Session) {
  try {
    await checkMayCreate(session)
    return true
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_ALLOWED") return false
    throw error
  }
}

const describeBranches = (access: Access): WorkspaceBranch[] =>
  access.branches.map((branch) => ({
    id: branch.id,
    slug: branch.slug,
    name: branch.name,
    code: branch.code,
    headOffice: branch.headOffice,
    state: stateName(branch.stateCode),
    stateCode: branch.stateCode,
    gstin: branch.gstin,
    closed: branch.closedAt !== null,
    permissions: access.permissionsIn(branch.id),
    roles: access.roleNames(branch.id),
    // Work does not begin on a page that is left out of the menu.
    startPage: branch.hiddenMenus.includes(access.startPageIn(branch.id))
      ? ""
      : access.startPageIn(branch.id),
    hiddenMenus: branch.hiddenMenus,
  }))

/** For the page where a person chooses an organisation. */
export async function getMyPlaces() {
  const session = await requireSession()
  const [places, invites, request, isAdmin] = await Promise.all([
    listMyOrganisations(session),
    listMyInvites(session),
    myRequest(session.userId),
    isPlatformAdmin(session.userId),
  ])
  return {
    request,
    isAdmin,
    ownsOne: places.some((access) => access.isOwner),
    organisations: places.map((access) => {
      const branches = describeBranches(access).filter((branch) => !branch.closed)
      // The same protection as inside: no details before the authenticator app was used.
      const isOpen = !access.needsMfa || session.mfaAt !== null
      return {
        ...describeOrganisation(access),
        branches,
        active: access.organisation.closedAt === null,
        /** Only owners go in while it is switched off. */
        canEnter: access.organisation.closedAt === null || access.isOwner,
        profile:
          isOpen && access.canEverywhere("organisation.view")
            ? profileOf(access.organisation)
            : null,
      }
    }),
    invites: invites.map(({ id, organisation, role, branch, invited_by }) => ({
      id,
      organisation,
      role,
      branch,
      invitedBy: invited_by,
    })),
  }
}

/** What the setup page of a new organisation starts with. Null when there is nothing to set up. */
export async function getSetup(organisation: string) {
  const session = await requireSession()
  try {
    return await inWorkspace(
      session,
      await getClient(),
      { organisation },
      "organisation.edit",
      async ({ access }) => {
        const head = access.branches.find((branch) => branch.headOffice)
        if (access.organisation.stage !== "setup" || !head) return null
        return {
          branch: head.slug,
          name: access.organisation.name,
          gstin: head.gstin ?? "",
          profile: profileOf(access.organisation),
        }
      }
    )
  } catch (error) {
    if (!(error instanceof AppError)) throw error
    if (error.code === "NOT_FOUND") notFound()
    if (error.code === "MFA_REQUIRED") redirect("/security?needed=1")
    if (error.code === "NOT_ALLOWED") return null
    throw error
  }
}

/** Checks that the person belongs here, then returns what the screens need. Null means no role yet. */
export const getWorkspace = cache(
  async (organisation: string): Promise<WorkspaceData | null> => {
    const session = await requireSession()
    const client = await getClient()
    try {
      const access = await inWorkspace(
        session,
        client,
        { organisation },
        "member",
        async (workspace) => workspace.access
      )
      const mine = await listMyOrganisations(session)
      return {
        user: {
          name: access.user.name,
          email: access.user.email,
          platformAdmin: await isPlatformAdmin(session.userId),
        },
        organisation: describeOrganisation(access),
        otherOrganisations: mine
          .map(describeOrganisation)
          .filter((other) => other.slug !== organisation),
        branches: describeBranches(access),
        everywhere: ALL_PERMISSIONS.filter((permission) =>
          access.canEverywhere(permission)
        ),
        isOwner: access.isOwner,
      }
    } catch (error) {
      if (!(error instanceof AppError)) throw error
      if (error.code === "NOT_FOUND") notFound()
      if (error.code === "MFA_REQUIRED") redirect("/security?needed=1")
      if (error.code === "NOT_ALLOWED") return null
      throw error
    }
  }
)
