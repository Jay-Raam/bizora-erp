import type { ApprovalCondition, ApprovalStep } from "@/shared/approvals/approval.schema"
import type { Paise } from "@/shared/money"

/** Decisions with no database, so every case can be tested by itself. */

export type Facts = {
  amount: Paise | null
  branchId: string | null
  requesterRoleIds: string[]
  departmentId?: string | null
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
      case "department":
        return facts.departmentId === condition.departmentId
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

const MINUTE = 60_000

/** The reminder goes out when a quarter of the time is left. */
export function deadlines(step: ApprovalStep, start: Date) {
  if (!step.timeLimit) return { dueAt: null, remindAt: null }
  const length = step.timeLimit.minutes * MINUTE
  return {
    dueAt: new Date(start.getTime() + length),
    remindAt: new Date(start.getTime() + length * 0.75),
  }
}

type Timed = {
  steps: ApprovalStep[]
  currentStep: number
  dueAt: Date | null
  lockedAt: Date | null
}

/** True from the very moment the time is over, also before the background job comes by. */
export const isLocked = (
  { steps, currentStep, dueAt, lockedAt }: Timed,
  now = new Date()
): boolean =>
  lockedAt !== null ||
  (dueAt !== null && dueAt <= now && steps[currentStep].timeLimit?.then.action === "lock")
