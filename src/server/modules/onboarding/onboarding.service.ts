import "server-only"
import { and, eq, inArray, isNull } from "drizzle-orm"
import {
  STEP_KEYS,
  STEPS,
  type SetupValues,
  type StepKey,
  type StepStatus,
} from "@/shared/onboarding/setup.schema"
import { addressLines } from "@/shared/organisation/profile.schema"
import { stateName } from "@/shared/india"
import {
  approvalRules,
  auditLog,
  branches,
  departments,
  documentSettings,
  employees,
  organisations,
} from "../../db/schema"
import { AppError } from "../../errors"
import type { Workspace } from "../access/workspace"
import { recordHistory } from "../history/record"

const record = (workspace: Workspace, action: string) =>
  recordHistory(workspace, {
    action,
    entityType: "organisation",
    entityId: workspace.access.organisation.id,
    label: workspace.access.organisation.name,
  })

/** Moves on only from the stage it expects, so that two clicks do it once. */
async function moveOn(
  { tx, access }: Workspace,
  from: "setup" | "tutorial" | "checklist",
  values: Partial<typeof organisations.$inferInsert>
) {
  const moved = await tx
    .update(organisations)
    .set(values)
    .where(
      and(eq(organisations.id, access.organisation.id), eq(organisations.stage, from))
    )
    .returning({ id: organisations.id })
  if (moved.length === 0) throw new AppError("CONFLICT", "This step is already done.")
}

/** Saves the details, and locks the ones that stand on papers and returns. */
export async function completeSetup(workspace: Workspace, values: SetupValues) {
  const { tx, access } = workspace
  const { name, gstin, profile } = values
  await moveOn(workspace, "setup", {
    name,
    profile,
    stage: "tutorial",
    setupLockedAt: new Date(),
  })
  const { address } = profile
  await tx
    .update(branches)
    .set({
      gstin: gstin || null,
      stateCode: address.stateCode,
      address: addressLines(address, stateName(address.stateCode)).join(", "),
    })
    .where(and(eq(branches.orgId, access.organisation.id), eq(branches.headOffice, true)))
  await record(workspace, "organisation.setup")
}

export async function finishTutorial(workspace: Workspace) {
  await moveOn(workspace, "tutorial", { stage: "checklist" })
}

/** "completed" when all are there, "inProgress" when some are. */
const share = (there: number, wanted: number): StepStatus =>
  there === 0 ? "pending" : there >= wanted ? "completed" : "inProgress"

/** Every status is worked out from what is saved, each time, and never stored. */
export async function loadSteps({ tx, access }: Workspace) {
  const orgId = access.organisation.id
  const [settings] = await tx
    .select({ payment: documentSettings.payment })
    .from(documentSettings)
    .where(eq(documentSettings.orgId, orgId))
  const bankFields = settings
    ? (["accountName", "accountNumber", "ifsc", "bankName"] as const).filter(
        (key) => (settings.payment[key] ?? "") !== ""
      ).length
    : 0
  const departmentCount = await tx.$count(
    departments,
    and(eq(departments.orgId, orgId), isNull(departments.closedAt))
  )
  const open = await tx
    .select()
    .from(branches)
    .where(and(eq(branches.orgId, orgId), isNull(branches.closedAt)))
  const roles = await tx.$count(
    auditLog,
    and(
      eq(auditLog.orgId, orgId),
      inArray(auditLog.action, ["role.created", "role.changed"])
    )
  )
  const people = await tx.$count(employees, eq(employees.orgId, orgId))
  const rules = await tx.$count(
    approvalRules,
    and(
      eq(approvalRules.orgId, orgId),
      eq(approvalRules.active, true),
      isNull(approvalRules.deletedAt)
    )
  )
  const prefixed = (column: "invoicePrefix" | "poPrefix" | "billPrefix") =>
    share(open.filter((branch) => branch[column] !== "").length, open.length)

  const status: Record<StepKey, StepStatus> = {
    bank: share(bankFields, 4),
    employeeSetup: share(
      Number(departmentCount > 0) +
        Number(access.organisation.employeeFieldsChosenAt !== null),
      2
    ),
    invoicePrefix: prefixed("invoicePrefix"),
    poPrefix: prefixed("poPrefix"),
    billPrefix: prefixed("billPrefix"),
    roles: share(roles, 1),
    employees: share(people, 1),
    approvals: share(rules, 1),
  }
  return STEP_KEYS.map((key) => ({ key, status: status[key] }))
}

/** Checks everything once more before the whole app opens. */
export async function finishOnboarding(workspace: Workspace) {
  const missing = (await loadSteps(workspace)).filter(
    (step) => step.status !== "completed"
  )
  if (missing.length > 0)
    throw new AppError(
      "CONFLICT",
      `Still to do: ${missing.map((step) => STEPS[step.key].title).join(", ")}.`
    )
  await moveOn(workspace, "checklist", { stage: "done" })
  await record(workspace, "organisation.onboarded")
}
