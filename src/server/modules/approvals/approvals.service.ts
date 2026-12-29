import "server-only"
import { and, asc, eq, isNull, sql } from "drizzle-orm"
import {
  APPROVAL_KINDS,
  type ApprovalKind,
  type ApprovalStep,
  type Approver,
} from "@/shared/approvals/approval.schema"
import { formatMoney, type Paise } from "@/shared/money"
import {
  approvalRequests,
  approvalRules,
  approvalTasks,
  memberships,
  roleAssignments,
  type ApprovalStatus,
} from "../../db/schema"
import { AppError, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"
import { queueCompanyEmails } from "../mail/company-email"
import { deadlines, fits, isLocked, isStepDone } from "./approvals.rules"
import {
  decidesFor,
  findApprovers,
  findPerson,
  findStandIns,
  type PersonFound,
} from "./approvers.repository"
import { approvalSubject } from "./subjects"

type Request = typeof approvalRequests.$inferSelect

export type NewRequest = {
  kind: ApprovalKind
  subjectId: string
  subjectVersion: number
  /** Leave empty for something about the whole organisation. */
  branchId: string | null
  title: string
  amount: Paise | null
  /** What happens when no rule covers it. Without this it needs no approval then. */
  otherwise?: ApprovalStep[]
}

// ---------- Asking ----------

/**
 * Starts an approval when a rule covers this. Returns false when none does, and the caller can
 * then go ahead at once.
 */
export async function requestApproval(
  workspace: Workspace,
  request: NewRequest
): Promise<boolean> {
  const { tx, access } = workspace
  const { otherwise, ...facts } = request
  const rule =
    (await findRule(workspace, request)) ??
    (otherwise && { name: "The usual way", steps: otherwise })
  if (!rule) return false

  await checkSomeoneCanApprove(workspace, request.kind, rule.steps, request.branchId)
  const [created] = await tx
    .insert(approvalRequests)
    .values({
      ...facts,
      orgId: access.organisation.id,
      ruleName: rule.name,
      steps: rule.steps,
      requestedBy: access.user.id,
    })
    .returning()
  await recordHistory(workspace, {
    action: "approval.asked",
    entityType: request.kind,
    entityId: request.subjectId,
    label: request.title,
    branchId: request.branchId,
    changes: [{ field: "Rule", before: null, after: rule.name }],
  })
  await startStep(workspace, created, 0)
  return true
}

/**
 * For something people ask for themselves: their manager decides. Without one it is whoever
 * approves in the branch, and otherwise an owner.
 */
export async function askManager(
  workspace: Workspace,
  kind: ApprovalKind,
  branchId: string
): Promise<ApprovalStep[]> {
  const manager: Approver[] = [{ type: "manager" }]
  const found = await findApprovers(
    workspace,
    kind,
    manager,
    branchId,
    workspace.access.user.id
  )
  return [
    {
      approvers: found.length > 0 ? manager : [{ type: "right" }],
      needs: "one",
      timeLimit: null,
    },
  ]
}

/** What would be asked, for showing the levels before anything is sent. */
export async function previewRule(
  workspace: Workspace,
  facts: Pick<NewRequest, "kind" | "amount" | "branchId">
) {
  const { branchId } = facts
  if (branchId && !workspace.access.branches.some((branch) => branch.id === branchId))
    return undefined
  return findRule(workspace, facts)
}

async function findRule(
  { tx, access }: Workspace,
  request: Pick<NewRequest, "kind" | "amount" | "branchId">
) {
  const orgId = access.organisation.id
  const rules = await tx
    .select()
    .from(approvalRules)
    .where(
      and(
        eq(approvalRules.orgId, orgId),
        eq(approvalRules.kind, request.kind),
        eq(approvalRules.active, true),
        isNull(approvalRules.deletedAt)
      )
    )
    .orderBy(asc(approvalRules.position), asc(approvalRules.id))
  if (rules.length === 0) return undefined

  const held = await tx
    .select({ roleId: roleAssignments.roleId, branchId: roleAssignments.branchId })
    .from(roleAssignments)
    .where(
      and(eq(roleAssignments.orgId, orgId), eq(roleAssignments.userId, access.user.id))
    )
  const { rows } = await tx.execute<{ id: string | null }>(
    sql`select department_of_user(${access.user.id}) as id`
  )
  const requesterRoleIds = held
    .filter((role) => role.branchId === null || role.branchId === request.branchId)
    .map((role) => role.roleId)
  return rules.find((rule) =>
    fits(rule.conditions, {
      amount: request.amount,
      branchId: request.branchId,
      requesterRoleIds,
      departmentId: rows[0].id,
    })
  )
}

/** Refuses now, rather than leaving a request that nobody could ever decide. */
async function checkSomeoneCanApprove(
  workspace: Workspace,
  kind: ApprovalKind,
  steps: ApprovalStep[],
  branchId: string | null
) {
  for (const step of steps) {
    if (
      (
        await approversOrOwners(
          workspace,
          kind,
          step.approvers,
          branchId,
          workspace.access.user.id
        )
      ).length > 0
    )
      continue
    throw new AppError(
      "CONFLICT",
      "This needs approval, and nobody except you can give it. Invite another person, or change the rule in Settings."
    )
  }
}

/** When nobody fits a step, it goes to the owners. It is never skipped. */
async function approversOrOwners(
  workspace: Workspace,
  kind: ApprovalKind,
  approvers: Approver[],
  branchId: string | null,
  requesterId: string
): Promise<PersonFound[]> {
  const found = await findApprovers(workspace, kind, approvers, branchId, requesterId)
  if (found.length > 0) return found
  return findApprovers(workspace, kind, [{ type: "owner" }], branchId, requesterId)
}

async function startStep(workspace: Workspace, request: Request, index: number) {
  const step = request.steps[index]
  const now = new Date()
  const people = await approversOrOwners(
    workspace,
    request.kind as ApprovalKind,
    step.approvers,
    request.branchId,
    request.requestedBy
  )
  await workspace.tx
    .update(approvalRequests)
    .set({ currentStep: index, stepStartedAt: now, ...deadlines(step, now) })
    .where(eq(approvalRequests.id, request.id))
  await addTasks(workspace, request, index, people, false)
  await tellApprovers(workspace, request, people, "asked")
}

async function addTasks(
  { tx, access }: Workspace,
  request: Request,
  step: number,
  people: PersonFound[],
  escalated: boolean
) {
  if (people.length === 0) return
  const insert = tx.insert(approvalTasks).values(
    people.map((person) => ({
      orgId: access.organisation.id,
      requestId: request.id,
      step,
      userId: person.id,
      escalated,
    }))
  )
  const target = [approvalTasks.requestId, approvalTasks.step, approvalTasks.userId]
  if (!escalated) await insert.onConflictDoNothing()
  // Someone who was already asked can now finish the step alone.
  else {
    await insert.onConflictDoUpdate({
      target,
      set: { escalated: true },
      setWhere: isNull(approvalTasks.decision),
    })
  }
}

// ---------- Deciding ----------

export async function decideApproval(
  workspace: Workspace,
  id: string,
  decision: "approved" | "rejected",
  comment: string
) {
  const { tx, access } = workspace
  const request = await lockRequest(workspace, id)
  if (request.status !== "waiting")
    throw new AppError("CONFLICT", "This request is already finished.")
  if (request.requestedBy === access.user.id) {
    throw new AppError(
      "NOT_ALLOWED",
      "You asked for this, so someone else has to decide it."
    )
  }
  if (isLocked(request))
    throw new AppError("CONFLICT", "The time for this is over. Unlock it first.")
  const task = await findMyTask(workspace, request)
  if (!task) throw new AppError("NOT_ALLOWED", "This is not waiting for you.")
  const subject = approvalSubject(request.kind)
  if (subject.sensitive && !workspace.proved) {
    throw new AppError("PROOF_REQUIRED", "Confirm that it is you first.")
  }

  await tx
    .update(approvalTasks)
    .set({ decision, decidedBy: access.user.id, decidedAt: new Date(), comment })
    .where(eq(approvalTasks.id, task.id))
  const instead =
    task.userId === access.user.id ? undefined : await findPerson(workspace, task.userId)
  await recordHistory(workspace, {
    action: `approval.${decision}`,
    entityType: request.kind,
    entityId: request.subjectId,
    label: request.title,
    branchId: request.branchId,
    changes: [
      {
        field: "Step",
        before: null,
        after: `${request.currentStep + 1} of ${request.steps.length}`,
      },
      ...(instead
        ? [{ field: "Standing in for", before: null, after: instead.name }]
        : []),
      ...(comment ? [{ field: "Comment", before: null, after: comment }] : []),
    ],
  })

  if (decision === "rejected") return stop(workspace, request, "rejected", comment)
  const step = request.steps[request.currentStep]
  if (!isStepDone(step.needs, await loadTaskStates(workspace, request))) return
  if (request.currentStep + 1 < request.steps.length) {
    return startStep(workspace, request, request.currentStep + 1)
  }
  await finish(workspace, request, "approved")
  await subject.onApproved(workspace, request.subjectId, request.subjectVersion)
  await tellRequester(workspace, request, "approved", comment)
}

/** The person's own task first, then one of somebody they stand in for. */
async function findMyTask(workspace: Workspace, request: Request) {
  const people = await decidesFor(workspace)
  const tasks = await workspace.tx
    .select()
    .from(approvalTasks)
    .where(
      and(
        eq(approvalTasks.requestId, request.id),
        eq(approvalTasks.step, request.currentStep),
        isNull(approvalTasks.decision)
      )
    )
  return people
    .map((id) => tasks.find((task) => task.userId === id))
    .find((task) => task !== undefined)
}

async function loadTaskStates({ tx }: Workspace, request: Request) {
  return tx
    .select({
      escalated: approvalTasks.escalated,
      decision: approvalTasks.decision,
      active: sql<boolean>`${memberships.userId} is not null`,
    })
    .from(approvalTasks)
    .leftJoin(
      memberships,
      and(
        eq(memberships.orgId, approvalTasks.orgId),
        eq(memberships.userId, approvalTasks.userId)
      )
    )
    .where(
      and(
        eq(approvalTasks.requestId, request.id),
        eq(approvalTasks.step, request.currentStep)
      )
    )
}

/**
 * Starts again from the first level after the time ran out. The old round is kept as it was, so
 * the history shows who had already decided.
 */
export async function unlockApproval(workspace: Workspace, id: string) {
  const request = await lockRequest(workspace, id)
  if (request.status !== "waiting" || !isLocked(request))
    throw new AppError("CONFLICT", "This is not locked.")
  if (!(await mayUnlock(workspace, request)))
    throw new AppError(
      "NOT_ALLOWED",
      "Only who sent it, an approver of this level or an owner can unlock it."
    )
  await finish(workspace, request, "expired")
  const { orgId, branchId, kind, subjectId, subjectVersion, title, amount } = request
  const { ruleName, steps, requestedBy } = request
  const [again] = await workspace.tx
    .insert(approvalRequests)
    .values({
      ...{ orgId, branchId, kind, subjectId, subjectVersion, title, amount },
      ...{ ruleName, steps, requestedBy },
    })
    .returning()
  await recordHistory(workspace, {
    action: "approval.unlocked",
    entityType: kind,
    entityId: subjectId,
    label: title,
    branchId,
  })
  await startStep(workspace, again, 0)
}

export async function mayUnlock(
  workspace: Workspace,
  request: { id: string; currentStep: number; requestedBy: string }
): Promise<boolean> {
  const { tx, access } = workspace
  if (access.isOwner || request.requestedBy === access.user.id) return true
  const people = await decidesFor(workspace)
  const asked = await tx
    .select({ userId: approvalTasks.userId })
    .from(approvalTasks)
    .where(
      and(
        eq(approvalTasks.requestId, request.id),
        eq(approvalTasks.step, request.currentStep)
      )
    )
  return asked.some((task) => people.includes(task.userId))
}

/** Takes a waiting request back, because its record is going to change. */
export async function withdrawRequest(
  workspace: Workspace,
  kind: ApprovalKind,
  subjectId: string
) {
  const [request] = await workspace.tx
    .select()
    .from(approvalRequests)
    .where(
      and(
        eq(approvalRequests.orgId, workspace.access.organisation.id),
        eq(approvalRequests.kind, kind),
        eq(approvalRequests.subjectId, subjectId),
        eq(approvalRequests.status, "waiting")
      )
    )
    .for("update")
  if (!request) throw new AppError("CONFLICT", "This is no longer waiting for approval.")
  await finish(workspace, request, "withdrawn")
}

async function stop(
  workspace: Workspace,
  request: Request,
  status: "rejected" | "expired",
  comment = ""
) {
  await finish(workspace, request, status)
  await approvalSubject(request.kind).onStopped(workspace, request.subjectId)
  await tellRequester(workspace, request, status, comment)
}

async function finish({ tx }: Workspace, request: Request, status: ApprovalStatus) {
  await tx
    .update(approvalRequests)
    .set({ status, finishedAt: new Date(), dueAt: null, remindAt: null })
    .where(eq(approvalRequests.id, request.id))
}

async function lockRequest({ tx, access }: Workspace, id: string): Promise<Request> {
  const [request] = await tx
    .select()
    .from(approvalRequests)
    .where(
      and(eq(approvalRequests.orgId, access.organisation.id), eq(approvalRequests.id, id))
    )
    .for("update")
  if (!request) throw notFound("The request")
  return request
}

// ---------- Time limits ----------

/**
 * Called by the background job. Reminds people, and when the time is over passes the request on
 * or ends it. It never approves anything.
 */
export async function attendToRequest(workspace: Workspace, id: string) {
  const request = await lockRequest(workspace, id)
  if (request.status !== "waiting" || request.lockedAt) return
  const step = request.steps[request.currentStep]
  const now = new Date()

  if (request.dueAt && request.dueAt <= now) {
    if (step.timeLimit?.then.action === "expire") {
      await recordAutomatic(workspace, request, "approval.expired")
      return stop(workspace, request, "expired")
    }
    if (step.timeLimit?.then.action === "lock") {
      await workspace.tx
        .update(approvalRequests)
        .set({ lockedAt: request.dueAt, dueAt: null, remindAt: null })
        .where(eq(approvalRequests.id, request.id))
      await recordAutomatic(workspace, request, "approval.locked")
      return tellRequester(workspace, request, "locked", "")
    }
    if (step.timeLimit) return escalate(workspace, request, step.timeLimit.then.to)
  }
  if (await everyoneLeft(workspace, request))
    return escalate(workspace, request, { type: "owner" })
  if (request.remindAt && request.remindAt <= now) {
    await workspace.tx
      .update(approvalRequests)
      .set({ remindAt: null })
      .where(eq(approvalRequests.id, request.id))
    await tellApprovers(
      workspace,
      request,
      await stillAsked(workspace, request),
      "reminded"
    )
  }
}

async function escalate(workspace: Workspace, request: Request, to: Approver) {
  const people = await approversOrOwners(
    workspace,
    request.kind as ApprovalKind,
    [to],
    request.branchId,
    request.requestedBy
  )
  await workspace.tx
    .update(approvalRequests)
    .set({ dueAt: null, remindAt: null })
    .where(eq(approvalRequests.id, request.id))
  await addTasks(workspace, request, request.currentStep, people, true)
  // Nobody at all can decide it any more, so it goes back to the person who asked.
  if (await everyoneLeft(workspace, request)) {
    await recordAutomatic(workspace, request, "approval.expired")
    return stop(workspace, request, "expired")
  }
  await recordAutomatic(
    workspace,
    request,
    "approval.escalated",
    people.map((person) => person.name).join(", ")
  )
  await tellApprovers(workspace, request, people, "escalated")
}

async function everyoneLeft(workspace: Workspace, request: Request) {
  const states = await loadTaskStates(workspace, request)
  return !states.some((task) => task.active && task.decision === null)
}

async function stillAsked(
  { tx, access }: Workspace,
  request: Request
): Promise<PersonFound[]> {
  const { rows } = await tx.execute<PersonFound>(sql`
    select u.id, u.name, u.email from approval_tasks t
    join memberships m on m.org_id = t.org_id and m.user_id = t.user_id
    join users u on u.id = t.user_id
    where t.org_id = ${access.organisation.id} and t.request_id = ${request.id}
      and t.step = ${request.currentStep} and t.decision is null`)
  return rows
}

function recordAutomatic(
  workspace: Workspace,
  request: Request,
  action: string,
  to?: string
) {
  return recordHistory(workspace, {
    action,
    entityType: request.kind,
    entityId: request.subjectId,
    label: request.title,
    branchId: request.branchId,
    changes: to ? [{ field: "Now also with", before: null, after: to }] : [],
  })
}

// ---------- Emails ----------

async function tellApprovers(
  workspace: Workspace,
  request: Request,
  people: PersonFound[],
  reason: "asked" | "reminded" | "escalated"
) {
  const standIns = await findStandIns(
    workspace,
    people.map((person) => person.id)
  )
  const requester = await findPerson(workspace, request.requestedBy)
  const everyone = new Map([...people, ...standIns].map((person) => [person.id, person]))
  everyone.delete(request.requestedBy)
  await queueCompanyEmails(
    workspace,
    [...everyone.values()].map((person) => ({
      kind: "approval-needed" as const,
      to: person.email,
      reason,
      requestedBy: requester?.name ?? "Someone who left",
      ...describeRequest(workspace, request),
    }))
  )
}

async function tellRequester(
  workspace: Workspace,
  request: Request,
  result: "approved" | "rejected" | "expired" | "locked",
  comment: string
) {
  const requester = await findPerson(workspace, request.requestedBy)
  if (!requester) return
  await queueCompanyEmails(workspace, [
    {
      kind: "approval-result",
      to: requester.email,
      result,
      by: workspace.access.user.name,
      comment,
      ...describeRequest(workspace, request),
    },
  ])
}

const describeRequest = ({ access }: Workspace, request: Request) => ({
  organisation: access.organisation.name,
  what: APPROVAL_KINDS[request.kind as ApprovalKind].label,
  title: request.title,
  amount: request.amount === null ? null : formatMoney(request.amount),
  path: `/o/${access.organisation.slug}/b/all/approvals?request=${request.id}`,
})
