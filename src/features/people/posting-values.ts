import type { PickedRecord } from "@/shared/trade/document.schema"

/** How the form holds a posting: a picked manager, and "none" where a select cannot be empty. */
export type PickedPosting = {
  branchId: string
  jobTitle: string
  department: string
  manager: PickedRecord | null
}

export const toPosting = ({
  department,
  manager,
  branchId,
  jobTitle,
}: PickedPosting) => ({
  branchId,
  jobTitle,
  departmentId: department === "none" || department === "" ? null : department,
  managerId: manager?.id ?? null,
})
