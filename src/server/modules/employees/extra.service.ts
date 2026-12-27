import "server-only"
import { eq } from "drizzle-orm"
import { extraField, type FieldValue } from "@/shared/people/extra-fields"
import { employees, organisations } from "../../db/schema"
import { AppError, notAllowed } from "../../errors"
import { decrypt, encrypt } from "../../security/crypto"
import type { Workspace } from "../access/workspace"
import { findChanges, recordHistory } from "../history/record"
import { lockEmployee, type Employee } from "./employees.service"

/** A sealed value only opens for the employee it was sealed for. */
const contextOf = (employeeId: string) => `employee ${employeeId} extra`

const open = ({ id, extra }: Employee): Record<string, string> =>
  extra ? (JSON.parse(decrypt(extra, contextOf(id))) as Record<string, string>) : {}

/** The fields the company asks for, each with what was filled in. */
export function extraOf({ access }: Workspace, employee: Employee): FieldValue[] {
  const values = open(employee)
  return access.organisation.employeeFields.map((key) => ({
    key,
    value: values[key] ?? "",
  }))
}

export async function saveExtra(workspace: Workspace, id: string, entries: FieldValue[]) {
  const { tx, access } = workspace
  const employee = await lockEmployee(workspace, id)
  if (!access.can("employee.edit", employee.branchId)) throw notAllowed()
  const asked = access.organisation.employeeFields
  // What was filled in for a field that is switched off now stays as it is.
  const before = open(employee)
  const after = { ...before }
  for (const { key, value } of entries) {
    if (!asked.includes(key))
      throw new AppError("INVALID", "This field is not asked for any more.", key)
    if (value === "") delete after[key]
    else after[key] = value
  }
  const changed = entries.filter(({ key }) => (before[key] ?? "") !== (after[key] ?? ""))
  if (changed.length === 0) return
  await tx
    .update(employees)
    .set({ extra: encrypt(JSON.stringify(after), contextOf(id)) })
    .where(eq(employees.id, id))
  await recordHistory(workspace, {
    action: "employee.changed",
    entityType: "employee",
    entityId: id,
    label: `${employee.name} (${employee.code})`,
    branchId: employee.branchId,
    // The history is read by more people than these details are for.
    changes: changed.map(({ key }) => ({
      field: extraField(key)!.label,
      before: null,
      after: "Changed",
    })),
  })
}

export async function setEmployeeFields(workspace: Workspace, keys: string[]) {
  const { tx, access } = workspace
  const names = (list: string[]) =>
    list.flatMap((key) => extraField(key)?.label ?? []).join(", ")
  const changes = findChanges(
    { fields: "Fields asked for" },
    { fields: names(access.organisation.employeeFields) },
    { fields: names(keys) }
  )
  // Saving "none" is a choice too, which the checklist of a new company waits for.
  await tx
    .update(organisations)
    .set({ employeeFields: keys, employeeFieldsChosenAt: new Date() })
    .where(eq(organisations.id, access.organisation.id))
  if (changes.length === 0) return
  await recordHistory(workspace, {
    action: "organisation.employeeFields",
    entityType: "organisation",
    entityId: access.organisation.id,
    label: access.organisation.name,
    changes,
  })
}
