"use client"

import { useWorkspace } from "./workspace-context"

/** Which branches will see a new customer, vendor, item or account. */
export function useBranchNote() {
  const { branch } = useWorkspace()
  return branch
    ? `Only ${branch.name} will see it.`
    : "Every branch will see it. For one branch only, choose that branch at the top left."
}
