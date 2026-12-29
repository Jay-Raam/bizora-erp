import "server-only"
import { and, asc, eq, isNull, sql } from "drizzle-orm"
import {
  type ApprovalCondition,
  type ApprovalRuleValues,
  type ApprovalStep,
} from "@/shared/approvals/approval.schema"
import { formatMoney } from "@/shared/money"
import { describeMinutes } from "@/shared/approvals/time"
import { approvalRules, branches, departments, memberships, roles } from "../../db/schema"
import { AppError, notAllowed, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import { findChanges, recordHistory } from "../history/record"
import { describeApprovers, loadNames } from "./approval-list.service"

const LABELS = {
  name: "Name",
  active: "In use",
  conditions: "When",
  steps: "Who approves",
}

const inUse = ({ access }: Workspace) =>
  and(eq(approvalRules.orgId, access.organisation.id), isNull(approvalRules.deletedAt))

export async function listApprovalRules(workspace: Workspace) {
  return workspace.tx
    .select()
    .from(approvalRules)
    .where(inUse(workspace))
    .orderBy(asc(approvalRules.kind), asc(approvalRules.position), asc(approvalRules.id))
}

/** Leave the id out to add a rule. New rules go last. */
export async function saveApprovalRule(
  workspace: Workspace,
  id: string | null,
  values: ApprovalRuleValues
) {
  const { tx, access } = workspace
  if (!access.canEverywhere(id ? "approvalRule.edit" : "approvalRule.add"))
    throw notAllowed()
  const before = id ? await findRule(workspace, id) : null
  if (before && before.kind !== values.kind) {
    throw new AppError(
      "INVALID",
      "A rule stays with its kind of request. Add a new rule instead."
    )
  }
  await checkNamesExist(workspace, values)

  const [rule] = before
    ? await tx
        .update(approvalRules)
        .set(changeable(values))
        .where(eq(approvalRules.id, before.id))
        .returning()
    : await tx
        .insert(approvalRules)
        .values({
          ...values,
          orgId: access.organisation.id,
          position: sql`(select coalesce(max(position), 0) + 1 from approval_rules
            where org_id = ${access.organisation.id} and kind = ${values.kind})`,
        })
        .returning()
  const changes = findChanges(
    LABELS,
    before ? await describeRule(workspace, before) : {},
    await describeRule(workspace, rule)
  )
  if (changes.length > 0) {
    await recordHistory(workspace, {
      action: before ? "approvalRule.changed" : "approvalRule.added",
      entityType: "approvalRule",
      entityId: rule.id,
      label: rule.name,
      changes,
    })
  }
  return rule.id
}

const changeable = ({ name, active, conditions, steps }: ApprovalRuleValues) => ({
  name,
  active,
  conditions,
  steps,
})

/** The first rule that fits is used, so the order matters. Moves a rule one place up. */
export async function moveApprovalRuleUp(workspace: Workspace, id: string) {
  const rule = await findRule(workspace, id)
  const rules = (await listApprovalRules(workspace)).filter(
    (entry) => entry.kind === rule.kind
  )
  const index = rules.findIndex((entry) => entry.id === id)
  if (index <= 0) return
  const order = [...rules]
  ;[order[index - 1], order[index]] = [order[index], order[index - 1]]
  for (const [position, entry] of order.entries()) {
    await workspace.tx
      .update(approvalRules)
      .set({ position: position + 1 })
      .where(eq(approvalRules.id, entry.id))
  }
  await recordHistory(workspace, {
    action: "approvalRule.moved",
    entityType: "approvalRule",
    entityId: id,
    label: rule.name,
    changes: [{ field: "Place", before: String(index + 1), after: String(index) }],
  })
}

/** Requests already running keep going, because they carry their own copy of the steps. */
export async function deleteApprovalRule(workspace: Workspace, id: string) {
  const rule = await findRule(workspace, id)
  await workspace.tx
    .update(approvalRules)
    .set({ deletedAt: new Date() })
    .where(eq(approvalRules.id, id))
  await recordHistory(workspace, {
    action: "approvalRule.deleted",
    entityType: "approvalRule",
    entityId: id,
    label: rule.name,
    changes: findChanges(LABELS, await describeRule(workspace, rule), {}),
  })
}

/** For choosing one in a rule. */
export const listDepartments = ({ tx, access }: Workspace) =>
  tx
    .select({ id: departments.id, name: departments.name })
    .from(departments)
    .where(eq(departments.orgId, access.organisation.id))
    .orderBy(departments.name)

async function findRule(workspace: Workspace, id: string) {
  const [rule] = await workspace.tx
    .select()
    .from(approvalRules)
    .where(and(inUse(workspace), eq(approvalRules.id, id)))
    .for("update")
  if (!rule) throw notFound("The rule")
  return rule
}

/** The rule is saved as a document, so its links are checked here and not by foreign keys. */
async function checkNamesExist(
  workspace: Workspace,
  { steps, conditions }: ApprovalRuleValues
) {
  const { tx, access } = workspace
  const orgId = access.organisation.id
  const known = {
    departments: (await listDepartments(workspace)).map((row) => row.id),
    roles: (
      await tx.select({ id: roles.id }).from(roles).where(eq(roles.orgId, orgId))
    ).map((row) => row.id),
    people: (
      await tx
        .select({ id: memberships.userId })
        .from(memberships)
        .where(eq(memberships.orgId, orgId))
    ).map((row) => row.id),
    branches: (
      await tx.select({ id: branches.id }).from(branches).where(eq(branches.orgId, orgId))
    ).map((row) => row.id),
  }
  const approvers = steps.flatMap((step) => [
    ...step.approvers,
    ...(step.timeLimit?.then.action === "escalate" ? [step.timeLimit.then.to] : []),
  ])
  const allKnown =
    approvers.every(
      (approver) =>
        (approver.type !== "role" || known.roles.includes(approver.roleId)) &&
        (approver.type !== "person" || known.people.includes(approver.userId))
    ) &&
    conditions.every(
      (condition) =>
        (condition.fact !== "branch" || known.branches.includes(condition.branchId)) &&
        (condition.fact !== "requesterRole" || known.roles.includes(condition.roleId)) &&
        (condition.fact !== "department" ||
          known.departments.includes(condition.departmentId))
    )
  if (!allKnown) throw notFound("A role, person or branch in this rule")
}

type RuleText = {
  name: string
  active: boolean
  conditions: ApprovalCondition[]
  steps: ApprovalStep[]
}

/** The rule in words, for history. */
async function describeRule(workspace: Workspace, rule: RuleText) {
  const { tx, access } = workspace
  const departmentNames = await listDepartments(workspace)
  const names = await loadNames(tx, rule.steps)
  const roleNames = await tx
    .select({ id: roles.id, name: roles.name })
    .from(roles)
    .where(eq(roles.orgId, access.organisation.id))
  const nameOf = (list: { id: string; name: string }[], id: string) =>
    list.find((entry) => entry.id === id)?.name ?? "unknown"

  const when = rule.conditions.map((condition) => {
    if (condition.fact === "amount") {
      return `amount ${condition.is === "above" ? "above" : "up to"} ${formatMoney(condition.paise)}`
    }
    if (condition.fact === "branch")
      return `branch is ${nameOf(access.branches, condition.branchId)}`
    if (condition.fact === "department")
      return `department is ${nameOf(departmentNames, condition.departmentId)}`
    return `asked by ${nameOf(roleNames, condition.roleId)}`
  })
  const steps = rule.steps.map((step, index) => {
    const limit = step.timeLimit
    const time = limit
      ? ` within ${describeMinutes(limit.minutes)}, then ${{ expire: "it expires", lock: "it is locked", escalate: "it is passed on" }[limit.then.action]}`
      : ""
    return `${index + 1}. ${describeApprovers(step, names)}${time}${step.note ? ` ("${step.note}")` : ""}`
  })
  return {
    name: rule.name,
    active: rule.active ? "Yes" : "No",
    conditions: when.join(" and ") || "always",
    steps: steps.join("; "),
  }
}
