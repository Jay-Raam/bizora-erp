import "server-only"
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm"
import { formatDate, type IsoDate } from "@/shared/dates"
import { formatRate } from "@/shared/gst"
import { formatMoney } from "@/shared/money"
import type { ComponentValues, PaySettingsValues } from "@/shared/payroll/payroll.schema"
import {
  RULE_KINDS,
  type PayRuleValues,
  type RuleKind,
  type TaxSlabs,
} from "@/shared/payroll/rules.schema"
import { payComponents, payRules, paySettings } from "../../db/schema"
import { AppError, isUniqueViolation, notFound } from "../../errors"
import type { Workspace } from "../access/workspace"
import { findChanges, recordHistory } from "../history/record"

const orgOf = (workspace: Workspace) => workspace.access.organisation.id

function record(
  workspace: Workspace,
  action: string,
  label: string,
  changes: ReturnType<typeof findChanges> = []
) {
  return recordHistory(workspace, {
    action,
    entityType: "paySetup",
    entityId: orgOf(workspace),
    label,
    changes,
  })
}

/** The rates and the parts of a salary. They say nothing about any person. */
export async function getPaySetup(workspace: Workspace) {
  return {
    settings: await findSettings(workspace),
    components: await listComponents(workspace),
    rules: await workspace.tx
      .select()
      .from(payRules)
      .where(eq(payRules.orgId, orgOf(workspace)))
      .orderBy(asc(payRules.kind), asc(payRules.place), desc(payRules.startsOn)),
  }
}

export async function findSettings(workspace: Workspace) {
  const [settings] = await workspace.tx
    .select()
    .from(paySettings)
    .where(eq(paySettings.orgId, orgOf(workspace)))
  return settings ?? null
}

export async function listComponents(workspace: Workspace) {
  return workspace.tx
    .select()
    .from(payComponents)
    .where(and(eq(payComponents.orgId, orgOf(workspace)), isNull(payComponents.closedAt)))
    .orderBy(payComponents.position, payComponents.id)
}

const LABELS = {
  pf: "PF",
  esi: "ESI",
  tax: "Income tax",
  overtime: "Overtime",
  places: "Professional tax",
}
const describe = (settings: PaySettingsValues) => ({
  pf: settings.pfOn ? `On ${settings.pfCode}`.trim() : "Off",
  esi: settings.esiOn ? `On ${settings.esiCode}`.trim() : "Off",
  tax: settings.taxOn ? `On ${settings.tan}`.trim() : "Off",
  overtime: settings.overtimePercent === 0 ? "Not paid" : `${settings.overtimePercent}%`,
  places: settings.taxPlaces.map((entry) => entry.place).join("; "),
})

export async function savePaySettings(workspace: Workspace, values: PaySettingsValues) {
  const { tx, access } = workspace
  const known = new Set(access.branches.map((branch) => branch.id))
  if (values.taxPlaces.some((entry) => !known.has(entry.branchId)))
    throw notFound("The branch")
  const before = await findSettings(workspace)
  await tx
    .insert(paySettings)
    .values({ ...values, orgId: orgOf(workspace) })
    .onConflictDoUpdate({ target: paySettings.orgId, set: values })
  const changes = findChanges(LABELS, before ? describe(before) : {}, describe(values))
  if (changes.length > 0)
    await record(workspace, "paySettings.changed", "Payroll", changes)
}

/** Changes count for every payroll that is not finished. Finished ones keep what they used. */
export async function saveComponent(
  workspace: Workspace,
  id: string | null,
  values: ComponentValues
): Promise<string> {
  const { tx } = workspace
  const [saved] = await withFreeName(async () =>
    id
      ? tx
          .update(payComponents)
          .set(values)
          .where(
            and(
              eq(payComponents.orgId, orgOf(workspace)),
              eq(payComponents.id, id),
              isNull(payComponents.closedAt)
            )
          )
          .returning()
      : tx
          .insert(payComponents)
          .values({
            ...values,
            orgId: orgOf(workspace),
            position: (await listComponents(workspace)).length + 1,
          })
          .returning()
  )
  if (!saved) throw notFound("This part of the salary")
  await record(
    workspace,
    id ? "payComponent.changed" : "payComponent.added",
    saved.name,
    [
      {
        field: "Counts as wages",
        before: null,
        after: saved.isWage ? "Yes" : "No",
      },
    ]
  )
  return saved.id
}

/** No longer offered. Salaries that have it keep it. */
export async function closeComponent(workspace: Workspace, id: string) {
  const [closed] = await workspace.tx
    .update(payComponents)
    .set({ closedAt: sql`now()` })
    .where(
      and(
        eq(payComponents.orgId, orgOf(workspace)),
        eq(payComponents.id, id),
        isNull(payComponents.closedAt)
      )
    )
    .returning()
  if (!closed) throw notFound("This part of the salary")
  await record(workspace, "payComponent.closed", closed.name)
}

async function withFreeName<Result>(work: () => Promise<Result>): Promise<Result> {
  try {
    return await work()
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    throw new AppError("CONFLICT", "There is already one with this name.", "name")
  }
}

/** Adds rates from a day on, or corrects the ones that begin on that day. */
export async function savePayRule(
  workspace: Workspace,
  rule: { place: string; startsOn: IsoDate } & PayRuleValues
) {
  if ((rule.kind === "pt") !== (rule.place !== ""))
    throw new AppError("INVALID", "Enter the place for professional tax.", "place")
  const { kind, place, startsOn, values } = rule
  const key = and(
    eq(payRules.orgId, orgOf(workspace)),
    eq(payRules.kind, kind),
    eq(payRules.place, place),
    eq(payRules.startsOn, startsOn)
  )
  const [before] = await workspace.tx.select().from(payRules).where(key).for("update")
  if (before) await workspace.tx.update(payRules).set({ values }).where(key)
  else
    await workspace.tx
      .insert(payRules)
      .values({ orgId: orgOf(workspace), kind, place, startsOn, values })
  await record(
    workspace,
    "payRule.changed",
    [RULE_KINDS[kind], place, `from ${formatDate(startsOn)}`].filter(Boolean).join(", "),
    [
      {
        field: "Rates",
        before: before
          ? describeRule({ kind, values: before.values } as PayRuleValues)
          : null,
        after: describeRule(rule),
      },
    ]
  )
}

const slabText = (slabs: TaxSlabs) =>
  slabs
    .map((slab) => `above ${formatMoney(slab.above)} ${formatRate(slab.rate)}`)
    .join(", ")

function describeRule(rule: PayRuleValues): string {
  switch (rule.kind) {
    case "pf":
      return `Limit ${formatMoney(rule.values.limit)}, employee ${formatRate(rule.values.employee)}, employer ${formatRate(rule.values.employer)}, pension ${formatRate(rule.values.pension)}, insurance ${formatRate(rule.values.insurance)}, charges ${formatRate(rule.values.admin)}`
    case "esi":
      return `Limit ${formatMoney(rule.values.limit)}, employee ${formatRate(rule.values.employee)}, employer ${formatRate(rule.values.employer)}`
    case "pt":
      return `Every ${rule.values.period === "half" ? "half-year" : "month"}: ${rule.values.slabs
        .map((slab) => `above ${formatMoney(slab.above)} ${formatMoney(slab.amount)}`)
        .join(", ")}`
    case "tax":
      return `New rules: ${slabText(rule.values.new.slabs)}. Old rules: ${slabText(rule.values.old.slabs)}. Cess ${formatRate(rule.values.cess)}`
  }
}

/** The rates that hold on a day: the newest that have begun by then. */
export async function rulesOn(workspace: Workspace, date: IsoDate) {
  const rows = await workspace.tx
    .select()
    .from(payRules)
    .where(
      and(eq(payRules.orgId, orgOf(workspace)), sql`${payRules.startsOn} <= ${date}`)
    )
    .orderBy(desc(payRules.startsOn))
  return <Kind extends RuleKind>(kind: Kind, place = "") =>
    (rows.find((row) => row.kind === kind && row.place === place)?.values ?? null) as
      Extract<PayRuleValues, { kind: Kind }>["values"] | null
}
