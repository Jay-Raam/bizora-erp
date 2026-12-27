import type { ApprovalCondition, ApprovalStep } from "@/shared/approvals/approval.schema"
import type { Paise } from "@/shared/money"

/** Decisions with no database, so every case can be tested by itself. */

export type Facts = {
  amount: Paise | null
  branchId: string | null
  requesterRoleIds: string[]
}

export function fits(conditions: ApprovalCondition[], facts: Facts): boolean {
  return conditions.every((condition) => {
    switch (condition.fact) {
      case "amount":
        if (facts.amount === null) return false
        return condition.is === "above"
          ? facts.amount > condition.paise
          : facts.amount <= condition.paise
      case "branch":
        return facts.branchId === condition.branchId
      case "requesterRole":
        return facts.requesterRoleIds.includes(condition.roleId)
    }
  })
}

export type TaskState = {
  escalated: boolean
  decision: "approved" | "rejected" | null
  /** False once the person has left the organisation. */
  active: boolean
}

export function isStepDone(needs: ApprovalStep["needs"], tasks: TaskState[]): boolean {
  const approved = tasks.filter((task) => task.decision === "approved")
  if (approved.length === 0) return false
  // Someone asked because nobody else decided can finish the step alone.
  if (needs === "one" || approved.some((task) => task.escalated)) return true
  return tasks.every(
    (task) => task.escalated || task.decision === "approved" || !task.active
  )
}

const HOUR = 60 * 60_000

/** The reminder goes out when a quarter of the time is left. */
export function deadlines(step: ApprovalStep, start: Date) {
  if (!step.timeLimit) return { dueAt: null, remindAt: null }
  const length = step.timeLimit.hours * HOUR
  return {
    dueAt: new Date(start.getTime() + length),
    remindAt: new Date(start.getTime() + length * 0.75),
  }
}
