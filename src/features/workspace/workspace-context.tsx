"use client"

import { createContext, useContext } from "react"
import type { Permission } from "@/shared/permissions"
import { ALL_BRANCHES, type WorkspaceBranch, type WorkspaceData } from "./workspace-data"

type Workspace = WorkspaceData & {
  /** The chosen branch, or null when all of the person's branches are shown. */
  branch: WorkspaceBranch | null
  openBranches: WorkspaceBranch[]
  basePath: string
  /** The place to send with every API request. */
  at: { organisation: string; branch: string | null }
  includes: (record: { organisation: string; branch: string }) => boolean
  /** Checks one branch, or whether any branch in view allows it. */
  can: (permission: Permission, branchSlug?: string) => boolean
  canEverywhere: (permission: Permission) => boolean
  /** For Settings, which cover the whole organisation whichever branch is open. */
  settings: {
    at: { organisation: string }
    /** Checks one branch, or whether any branch at all allows it. */
    can: (permission: Permission, branchSlug?: string) => boolean
  }
  branchName: (slug: string) => string
}

const WorkspaceContext = createContext<Workspace | null>(null)

export function WorkspaceProvider({
  data,
  branchSlug,
  children,
}: {
  data: WorkspaceData
  branchSlug: string
  children: React.ReactNode
}) {
  const { organisation, branches } = data
  const branch = branches.find((entry) => entry.slug === branchSlug) ?? null
  const inView = branch ? [branch] : branches

  const allowsIn =
    (places: WorkspaceBranch[]) => (permission: Permission, slug?: string) =>
      places.some(
        (entry) =>
          (slug === undefined || entry.slug === slug) &&
          entry.permissions.includes(permission)
      )

  const workspace: Workspace = {
    ...data,
    branch,
    openBranches: branches.filter((entry) => !entry.closed),
    basePath: `/o/${organisation.slug}/b/${branch?.slug ?? ALL_BRANCHES}`,
    at: { organisation: organisation.slug, branch: branch?.slug ?? null },
    includes: (record) =>
      record.organisation === organisation.slug &&
      inView.some((entry) => entry.slug === record.branch),
    can: allowsIn(inView),
    settings: { at: { organisation: organisation.slug }, can: allowsIn(branches) },
    canEverywhere: (permission) => data.everywhere.includes(permission),
    branchName: (slug) => branches.find((entry) => entry.slug === slug)?.name ?? slug,
  }

  return <WorkspaceContext value={workspace}>{children}</WorkspaceContext>
}

export function useWorkspace(): Workspace {
  const workspace = useContext(WorkspaceContext)
  if (!workspace) throw new Error("useWorkspace needs a WorkspaceProvider above it")
  return workspace
}
