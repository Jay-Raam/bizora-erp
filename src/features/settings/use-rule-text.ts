import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ApprovalDepartmentsDocument,
  ColleaguesDocument,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import type {
  ApprovalCondition,
  ApprovalStep,
  Approver,
} from "@/shared/approvals/approval.schema"
import { formatMoney } from "@/shared/money"
import { useRoles } from "@/features/roles/use-roles"

/** Says a rule in plain words, with the names of roles, people and branches. */
export function useRuleText() {
  const { settings, branches } = useWorkspace()
  const roles = useRoles().data ?? []
  const people = useApi(ColleaguesDocument, { at: settings.at }).data?.colleagues ?? []
  const departments =
    useApi(ApprovalDepartmentsDocument, { at: settings.at }).data?.approvalDepartments ??
    []
  const nameIn = (list: { id: string; name: string }[], id: string) =>
    list.find((entry) => entry.id === id)?.name ?? "you or someone who left"

  function describeApprover(approver: Approver): string {
    if (approver.type === "right") return "anyone who approves there"
    if (approver.type === "owner") return "an owner"
    if (approver.type === "manager") return "the manager of who asks"
    return approver.type === "role"
      ? nameIn(roles, approver.roleId)
      : nameIn(people, approver.userId)
  }

  function describeCondition(condition: ApprovalCondition): string {
    if (condition.fact === "amount") {
      return `${condition.is === "above" ? "above" : "up to"} ${formatMoney(condition.paise)}`
    }
    if (condition.fact === "branch") return `in ${nameIn(branches, condition.branchId)}`
    if (condition.fact === "department")
      return `from ${nameIn(departments, condition.departmentId)}`
    return `asked by ${nameIn(roles, condition.roleId)}`
  }

  return {
    describeWhen: (conditions: ApprovalCondition[]) =>
      conditions.length === 0
        ? "Always"
        : `When ${conditions.map(describeCondition).join(" and ")}`,
    describeWho: (step: ApprovalStep) =>
      step.approvers.map(describeApprover).join(step.needs === "all" ? " and " : " or "),
  }
}
