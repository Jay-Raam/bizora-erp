import type { Stage } from "@/shared/onboarding/setup.schema"
import type { Permission } from "@/shared/permissions"

/** Used in the page address in place of a branch, for the view of every branch. */
export const ALL_BRANCHES = "all"

export type WorkspaceBranch = {
  id: string
  slug: string
  name: string
  code: string
  headOffice: boolean
  state: string
  stateCode: string
  gstin: string | null
  closed: boolean
  /** What the signed-in person may do here. Only hides buttons: the API decides. */
  permissions: Permission[]
  roles: string[]
  /** The page their role begins with, such as "/sales/invoices". Empty for Home. */
  startPage: string
  /** Pages left out of the menu here. */
  hiddenMenus: string[]
}

export type WorkspaceOrganisation = {
  slug: string
  name: string
  trade: string
  /** A new organisation is set up before the rest of the app opens. */
  stage: Stage
  /** The version of the logo, or null when there is none. */
  logo: string | null
}

/** Everything the server tells the browser about where a person is working. */
export type WorkspaceData = {
  /** The platform admin approves new companies, outside every organisation. */
  user: { name: string; email: string; platformAdmin: boolean }
  organisation: WorkspaceOrganisation
  otherOrganisations: WorkspaceOrganisation[]
  /** Branches the person has a role in. */
  branches: WorkspaceBranch[]
  /** What they may do for the whole organisation. */
  everywhere: Permission[]
  /** Some things are for the owner alone, whatever rights others have. */
  isOwner: boolean
}
