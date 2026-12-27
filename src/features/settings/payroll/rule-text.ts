import { formatRate } from "@/shared/gst"
import { formatMoney } from "@/shared/money"
import { payRuleSchema } from "@/shared/payroll/rules.schema"
import type { Rule } from "./payroll-settings"

/** The API sends the values as they are saved. This gives them their shape back. */
export const readRule = (rule: Pick<Rule, "kind" | "values">) =>
  payRuleSchema.parse({ kind: rule.kind, values: rule.values })

export function describeRule(raw: Rule): string {
  const rule = readRule(raw)
  switch (rule.kind) {
    case "pf":
      return `${formatRate(rule.values.employee)} from the employee and ${formatRate(rule.values.employer)} from the company, on wages up to ${formatMoney(rule.values.limit)}.`
    case "esi":
      return `${formatRate(rule.values.employee)} from the employee and ${formatRate(rule.values.employer)} from the company, for wages up to ${formatMoney(rule.values.limit)}.`
    case "pt": {
      const last = rule.values.slabs[rule.values.slabs.length - 1]
      const every = rule.values.period === "half" ? "half-year" : "month"
      return `Up to ${formatMoney(last.amount)} every ${every}.`
    }
    case "tax":
      return `New rules: nothing up to ${formatMoney(rule.values.new.rebateUpTo)} a year, with ${formatMoney(rule.values.new.standardDeduction)} taken off first.`
  }
}
