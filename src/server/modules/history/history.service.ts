import "server-only"
import { and, eq, or, sql } from "drizzle-orm"
import { auditLog, branches } from "../../db/schema"
import {
  contains,
  pageAfter,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import { historyRights } from "@/shared/permissions"
import { notAllowed } from "../../errors"
import { narrowTo, type Workspace } from "../access/workspace"

export type HistorySort = "when" | "person" | "action"

const SORT: Record<HistorySort, SortColumn> = {
  when: { column: auditLog.seq, type: "bigint" },
  person: { column: auditLog.actorName, type: "text" },
  action: { column: auditLog.action, type: "text" },
}

export type HistoryRequest = PageRequest<HistorySort> & {
  entityType?: string | null
  entityId?: string | null
}

/** The whole history has one right. Without it, only one record at a time, by the right of its page. */
async function narrowToHistory(
  workspace: Workspace,
  { entityType, entityId }: HistoryRequest
): Promise<Workspace> {
  const { access } = workspace
  if (access.canSomewhere("history.view")) return narrowTo(workspace, "history.view")
  const right = historyRights(entityType ?? "").find((one) => access.canSomewhere(one))
  if (!right || !entityId) throw notAllowed()
  return narrowTo(workspace, right)
}

export async function listHistory(workspace: Workspace, request: HistoryRequest) {
  const { tx, access } = await narrowToHistory(workspace, request)
  const page = pageAfter(request, SORT, auditLog.id, { field: "when", descending: true })
  const matches = and(
    eq(auditLog.orgId, access.organisation.id),
    request.entityType ? eq(auditLog.entityType, request.entityType) : undefined,
    request.entityId ? eq(auditLog.entityId, request.entityId) : undefined,
    request.search
      ? or(
          contains(auditLog.entityLabel, request.search),
          contains(auditLog.actorName, request.search)
        )
      : undefined
  )
  const total = await tx.$count(auditLog, matches)
  const rows = await tx
    .select({
      id: auditLog.id,
      at: auditLog.at,
      person: auditLog.actorName,
      role: auditLog.actorRole,
      action: auditLog.action,
      entityType: auditLog.entityType,
      label: auditLog.entityLabel,
      branch: branches.name,
      changes: auditLog.changes,
      ip: auditLog.ip,
      sortValue: page.sortValue,
    })
    .from(auditLog)
    .leftJoin(branches, eq(branches.id, auditLog.branchId))
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return page.finish(rows, total)
}

/** Recalculates every link. Returns the first damaged entry, or null when all are intact. */
export async function findHistoryProblem({ tx }: Workspace): Promise<number | null> {
  const { rows } = await tx.execute<{ problem: string | null }>(
    sql`select audit_log_first_problem() as problem`
  )
  return rows[0].problem === null ? null : Number(rows[0].problem)
}
