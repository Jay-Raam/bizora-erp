import "server-only"
import { auditLog, type HistoryChange } from "../../db/schema"
import type { Workspace } from "../access/workspace"

type Entry = {
  /** What happened, as "thing.verb", such as "branch.closed". */
  action: string
  entityType: string
  entityId?: string
  /** The name people know it by. Kept as it was at the time. */
  label: string
  branchId?: string | null
  changes?: HistoryChange[]
}

/** Call inside the same transaction as the change, so there is never one without the other. */
export async function recordHistory(
  { tx, access, client }: Pick<Workspace, "tx" | "access" | "client">,
  entry: Entry
) {
  const branchId = entry.branchId ?? null
  await tx.insert(auditLog).values({
    orgId: access.organisation.id,
    branchId,
    actorId: access.user.id || null,
    actorName: access.user.name,
    actorRole:
      access.roleNames(branchId).join(", ") || (access.user.id ? "Member" : "System"),
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    entityLabel: entry.label,
    changes: entry.changes ?? [],
    ip: client.ip,
    userAgent: client.userAgent?.slice(0, 300),
  })
}

/** Lists only the fields that are different. */
export function findChanges(
  labels: Record<string, string>,
  before: Record<string, unknown>,
  after: Record<string, unknown>
): HistoryChange[] {
  const toText = (value: unknown) =>
    value === null || value === undefined || value === "" ? null : String(value)
  return Object.entries(labels)
    .map(([key, field]) => ({
      field,
      before: toText(before[key]),
      after: toText(after[key]),
    }))
    .filter((change) => change.before !== change.after)
}
