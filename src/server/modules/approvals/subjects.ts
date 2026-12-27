import "server-only"
import type { ApprovalKind } from "@/shared/approvals/approval.schema"
import type { Workspace } from "../access/workspace"

export type SubjectDetail = { label: string; value: string; before?: string | null }

/**
 * What a module tells the approval engine about its records. The engine never needs to know
 * what a journal or a bill is, so a new kind of record needs no change here.
 */
export type ApprovalSubject = {
  /** Asks the approver for their password or app code again. */
  sensitive: boolean
  /** Does what was asked. Throw to stop the approval, for example when the record has changed. */
  onApproved: (workspace: Workspace, id: string, version: number) => Promise<void>
  /** Puts the record back after it was rejected or ran out of time. */
  onStopped: (workspace: Workspace, id: string) => Promise<void>
  /** What the approver sees before deciding. */
  describe: (
    workspace: Workspace,
    id: string
  ) => Promise<{
    summary: string
    details: SubjectDetail[]
    path: string
    /** Where a file that belongs to it is fetched, without the organisation. */
    attachment?: string
  }>
}

const subjects = new Map<ApprovalKind, ApprovalSubject>()

export function registerApprovalSubject(kind: ApprovalKind, subject: ApprovalSubject) {
  subjects.set(kind, subject)
}

export function approvalSubject(kind: string): ApprovalSubject {
  const subject = subjects.get(kind as ApprovalKind)
  if (!subject) throw new Error(`Nothing handles approvals of "${kind}"`)
  return subject
}
