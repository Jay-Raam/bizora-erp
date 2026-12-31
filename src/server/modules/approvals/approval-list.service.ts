import "server-only"
import { and, desc, eq, inArray, or, sql } from "drizzle-orm"
import type {
  ApprovalKind,
  ApprovalStep,
  Approver,
} from "@/shared/approvals/approval.schema"
import { approvalRequests, approvalTasks, branches, roles, users } from "../../db/schema"
import { notFound } from "../../errors"
import {
  contains,
  pageAfter,
  type PageRequest,
  type SortColumn,
} from "../../graphql/pages"
import type { Workspace } from "../access/workspace"
import { mayUnlock } from "./approvals.service"
import { decidesFor } from "./approvers.repository"
import { approvalSubject } from "./subjects"
import { nameOrLeft } from "../team/person-name"

export type ApprovalSort = "asked" | "title"
export const APPROVAL_VIEWS = ["others", "sent", "decided"] as const
export type ApprovalView = (typeof APPROVAL_VIEWS)[number]

const SORT: Record<ApprovalSort, SortColumn> = {
  asked: { column: approvalRequests.requestedAt, type: "timestamptz" },
  title: { column: approvalRequests.title, type: "text" },
}

/** The same as isLocked in approvals.rules.ts, for a whole list. */
const locked = sql<boolean>`(${approvalRequests.status} = 'waiting' and (${approvalRequests.lockedAt} is not null
  or coalesce(${approvalRequests.dueAt} <= now() and ${approvalRequests.steps} -> ${approvalRequests.currentStep}::int
    -> 'timeLimit' -> 'then' ->> 'action' = 'lock', false)))`

const fields = {
  id: approvalRequests.id,
  kind: approvalRequests.kind,
  title: approvalRequests.title,
  amount: approvalRequests.amount,
  status: approvalRequests.status,
  dueAt: approvalRequests.dueAt,
  locked,
  requestedAt: approvalRequests.requestedAt,
  requestedBy: nameOrLeft,
  branch: branches.name,
}

/** True when the current step waits for this person, or for someone they stand in for. */
async function waitsForMe(workspace: Workspace) {
  const people = await decidesFor(workspace)
  return sql<boolean>`(${approvalRequests.status} = 'waiting' and not ${locked}
    and ${approvalRequests.requestedBy} <> ${workspace.access.user.id}
    and exists (select 1 from ${approvalTasks} t where t.request_id = ${approvalRequests.id}
      and t.step = ${approvalRequests.currentStep} and t.decision is null and t.user_id in ${people}))`
}

const inOrganisation = ({ access }: Workspace) =>
  eq(approvalRequests.orgId, access.organisation.id)

/** What this person can decide now, the most urgent first. */
export async function listWaitingForMe(workspace: Workspace) {
  return workspace.tx
    .select({ ...fields, waitsForMe: sql<boolean>`true` })
    .from(approvalRequests)
    .leftJoin(users, eq(users.id, approvalRequests.requestedBy))
    .leftJoin(branches, eq(branches.id, approvalRequests.branchId))
    .where(and(inOrganisation(workspace), await waitsForMe(workspace)))
    .orderBy(sql`${approvalRequests.dueAt} asc nulls last`, approvalRequests.id)
    .limit(100)
}

/** What the person sent or decided, or every other request they may see. Newest first. */
export async function listApprovals(
  workspace: Workspace,
  request: PageRequest<ApprovalSort> & { view?: ApprovalView | null }
) {
  const { tx } = workspace
  const page = pageAfter(request, SORT, approvalRequests.id, {
    field: "asked",
    descending: true,
  })
  const me = workspace.access.user.id
  const sent = sql`(${approvalRequests.requestedBy} = ${me})`
  const decided = sql`exists (select 1 from ${approvalTasks} t
    where t.request_id = ${approvalRequests.id} and t.decided_by = ${me})`
  const chosen = {
    others: async () =>
      sql`(not ${await waitsForMe(workspace)} and not ${sent} and not ${decided})`,
    sent: async () => sent,
    decided: async () => decided,
  }
  // Without a view it is everything that does not wait for this person.
  const wanted = request.view
    ? await chosen[request.view]()
    : sql`not ${await waitsForMe(workspace)}`
  const matches = and(
    inOrganisation(workspace),
    wanted,
    request.search
      ? or(
          contains(approvalRequests.title, request.search),
          contains(users.name, request.search)
        )
      : undefined
  )
  const [{ total }] = await tx
    .select({ total: sql<number>`count(*)::int` })
    .from(approvalRequests)
    .leftJoin(users, eq(users.id, approvalRequests.requestedBy))
    .where(matches)
  const rows = await tx
    .select({ ...fields, waitsForMe: sql<boolean>`false`, sortValue: page.sortValue })
    .from(approvalRequests)
    .leftJoin(users, eq(users.id, approvalRequests.requestedBy))
    .leftJoin(branches, eq(branches.id, approvalRequests.branchId))
    .where(and(matches, page.after))
    .orderBy(page.orderBy)
    .limit(page.size + 1)
  return page.finish(rows, total)
}

export async function getApproval(workspace: Workspace, id: string) {
  const { tx, access } = workspace
  const [request] = await tx
    .select({
      ...fields,
      subjectId: approvalRequests.subjectId,
      ruleName: approvalRequests.ruleName,
      steps: approvalRequests.steps,
      currentStep: approvalRequests.currentStep,
      requestedById: approvalRequests.requestedBy,
      waitsForMe: await waitsForMe(workspace),
    })
    .from(approvalRequests)
    .leftJoin(users, eq(users.id, approvalRequests.requestedBy))
    .leftJoin(branches, eq(branches.id, approvalRequests.branchId))
    .where(and(inOrganisation(workspace), eq(approvalRequests.id, id)))
  if (!request) throw notFound("The request")
  return {
    ...request,
    isMine: request.requestedById === access.user.id,
    mayUnlock:
      request.locked &&
      (await mayUnlock(workspace, { ...request, requestedBy: request.requestedById })),
    ...(await approvalSubject(request.kind).describe(workspace, request.subjectId)),
    steps: await describeSteps(workspace, request),
  }
}

/** Every round of asking for one record, the newest first. */
export async function listRecordApprovals(
  workspace: Workspace,
  kind: ApprovalKind,
  subjectId: string
) {
  const rounds = await workspace.tx
    .select({
      ...fields,
      ruleName: approvalRequests.ruleName,
      steps: approvalRequests.steps,
      currentStep: approvalRequests.currentStep,
      finishedAt: approvalRequests.finishedAt,
      requestedById: approvalRequests.requestedBy,
      waitsForMe: await waitsForMe(workspace),
    })
    .from(approvalRequests)
    .leftJoin(users, eq(users.id, approvalRequests.requestedBy))
    .leftJoin(branches, eq(branches.id, approvalRequests.branchId))
    .where(
      and(
        inOrganisation(workspace),
        eq(approvalRequests.kind, kind),
        eq(approvalRequests.subjectId, subjectId)
      )
    )
    .orderBy(desc(approvalRequests.requestedAt), desc(approvalRequests.id))
    .limit(20)
  const described = []
  for (const round of rounds)
    described.push({
      ...round,
      isMine: round.requestedById === workspace.access.user.id,
      mayUnlock:
        round.locked &&
        (await mayUnlock(workspace, { ...round, requestedBy: round.requestedById })),
      steps: await describeSteps(workspace, round),
    })
  return described
}

/** The levels of a rule, before anybody was asked. */
export async function describeLevels({ tx }: Workspace, steps: ApprovalStep[]) {
  const names = await loadNames(tx, steps)
  return steps.map((step) => ({
    label: describeApprovers(step, names),
    state: "later" as StepState,
    note: step.note ?? "",
    minutes: step.timeLimit?.minutes ?? null,
    people: [],
  }))
}

type StepState = "done" | "current" | "later" | "stopped" | "locked"

async function describeSteps(
  { tx }: Workspace,
  request: {
    id: string
    status: string
    locked: boolean
    currentStep: number
    steps: ApprovalStep[]
  }
) {
  const tasks = await tx.execute<{
    step: number
    name: string
    decision: "approved" | "rejected" | null
    at: string | null
    comment: string
    escalated: boolean
    decidedBy: string | null
  }>(sql`
    select t.step, coalesce(u.name, 'Someone who left') as name, t.decision, t.decided_at as at, t.comment,
           t.escalated, case when t.decided_by <> t.user_id then d.name end as "decidedBy"
    from approval_tasks t left join users u on u.id = t.user_id left join users d on d.id = t.decided_by
    where t.request_id = ${request.id} order by t.escalated, u.name`)
  const names = await loadNames(tx, request.steps)

  return request.steps.map((step, index) => ({
    label: describeApprovers(step, names),
    state: stateOf(request, index),
    note: step.note ?? "",
    minutes: step.timeLimit?.minutes ?? null,
    people: tasks.rows
      .filter((task) => task.step === index)
      .map((task) => ({ ...task, at: task.at ? new Date(task.at) : null })),
  }))
}

function stateOf(
  request: { status: string; locked: boolean; currentStep: number },
  index: number
): StepState {
  if (request.status === "approved" || index < request.currentStep) return "done"
  if (index > request.currentStep) return "later"
  if (request.locked) return "locked"
  return request.status === "waiting" ? "current" : "stopped"
}

type Names = Map<string, string>

export async function loadNames(
  tx: Workspace["tx"],
  steps: ApprovalStep[]
): Promise<Names> {
  const all = steps.flatMap((step) => [
    ...step.approvers,
    ...(step.timeLimit?.then.action === "escalate" ? [step.timeLimit.then.to] : []),
  ])
  const roleIds = all.flatMap((approver) =>
    approver.type === "role" ? [approver.roleId] : []
  )
  const userIds = all.flatMap((approver) =>
    approver.type === "person" ? [approver.userId] : []
  )
  const found = [
    ...(roleIds.length
      ? await tx
          .select({ id: roles.id, name: roles.name })
          .from(roles)
          .where(inArray(roles.id, roleIds))
      : []),
    ...(userIds.length
      ? await tx
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, userIds))
      : []),
  ]
  return new Map(found.map(({ id, name }) => [id, name]))
}

function describeApprover(approver: Approver, names: Names): string {
  switch (approver.type) {
    case "manager":
      return "The manager of who asks"
    case "right":
      return "Anyone who approves here"
    case "owner":
      return "Owner"
    case "role":
      return names.get(approver.roleId) ?? "A role that was deleted"
    case "person":
      return names.get(approver.userId) ?? "Someone who left"
  }
}

export function describeApprovers(step: ApprovalStep, names: Names): string {
  const people = step.approvers.map((approver) => describeApprover(approver, names))
  if (step.needs === "all") return `Everyone: ${people.join(", ")}`
  return people.join(" or ")
}
