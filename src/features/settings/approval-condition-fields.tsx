"use client"

import { useState } from "react"
import { PlusIcon, XIcon } from "lucide-react"
import { useFieldArray, useFormContext, useFormState } from "react-hook-form"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { FieldError } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ApprovalDepartmentsDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import {
  APPROVAL_KINDS,
  type ApprovalCondition,
  type ApprovalKind,
  type ApprovalRuleValues,
  type Fact,
} from "@/shared/approvals/approval.schema"
import { parseRupees, toRupeesText } from "@/shared/money"
import { Choice } from "./choice"
import { useRoles } from "@/features/roles/use-roles"

const FACT_LABELS: Record<Fact, string> = {
  amount: "The amount is",
  branch: "The branch is",
  requesterRole: "It is asked by",
  department: "Who asks works in",
}
const NEW: Record<Fact, ApprovalCondition> = {
  amount: { fact: "amount", is: "above", paise: 0 },
  branch: { fact: "branch", branchId: "" },
  requesterRole: { fact: "requesterRole", roleId: "" },
  department: { fact: "department", departmentId: "" },
}

/** The "when" lines of a rule. All of them have to be true. */
export function ConditionFields({ kind }: { kind: ApprovalKind }) {
  const { control } = useFormContext<ApprovalRuleValues>()
  const { errors } = useFormState({ control })
  const conditions = useFieldArray({ control, name: "conditions" })
  const facts: readonly Fact[] = APPROVAL_KINDS[kind].facts

  return (
    <>
      {conditions.fields.length === 0 && (
        <p className="text-sm text-muted-foreground">Always, for every request.</p>
      )}
      {conditions.fields.map((condition, index) => (
        <div key={condition.id} className="flex flex-col gap-1.5">
          <span className="text-sm">
            {index > 0 && "and "}
            {index > 0
              ? FACT_LABELS[condition.fact].toLowerCase()
              : FACT_LABELS[condition.fact]}
          </span>
          <div className="flex items-center gap-2">
            <ConditionValue
              condition={condition}
              onChange={(value) => conditions.update(index, value)}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remove condition ${index + 1}`}
              onClick={() => conditions.remove(index)}
            >
              <XIcon />
            </Button>
          </div>
          {errors.conditions?.[index] && (
            <FieldError>Choose a value, or remove this line.</FieldError>
          )}
        </div>
      ))}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" className="self-start">
            <PlusIcon /> Add condition
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {facts.map((fact) => (
            <DropdownMenuItem key={fact} onSelect={() => conditions.append(NEW[fact])}>
              {FACT_LABELS[fact]}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

function ConditionValue({
  condition,
  onChange,
}: {
  condition: ApprovalCondition
  onChange: (condition: ApprovalCondition) => void
}) {
  const { branches, settings } = useWorkspace()
  const departments =
    useApi(ApprovalDepartmentsDocument, { at: settings.at }).data?.approvalDepartments ??
    []
  const roles = useRoles().data ?? []
  switch (condition.fact) {
    case "amount":
      return (
        <>
          <Choice
            label="Compare"
            className="w-28 shrink-0"
            value={condition.is}
            options={[
              { value: "above", label: "above" },
              { value: "upTo", label: "up to" },
            ]}
            onChange={(is) => onChange({ ...condition, is: is as "above" | "upTo" })}
          />
          <AmountBox
            paise={condition.paise}
            onChange={(paise) => onChange({ ...condition, paise })}
          />
        </>
      )
    case "branch":
      return (
        <Choice
          label="Branch"
          value={condition.branchId}
          options={branches.map((branch) => ({ value: branch.id, label: branch.name }))}
          onChange={(branchId) => onChange({ ...condition, branchId })}
        />
      )
    case "requesterRole":
      return (
        <Choice
          label="Role"
          value={condition.roleId}
          options={roles.map((role) => ({ value: role.id, label: role.name }))}
          onChange={(roleId) => onChange({ ...condition, roleId })}
        />
      )
    case "department":
      return (
        <Choice
          label="Department"
          value={condition.departmentId}
          options={departments.map(({ id, name }) => ({ value: id, label: name }))}
          onChange={(departmentId) => onChange({ ...condition, departmentId })}
        />
      )
  }
}

/** Keeps the text as typed, and hands on every amount at once, so none is lost when Enter sends it. */
function AmountBox({
  paise,
  onChange,
}: {
  paise: number
  onChange: (paise: number) => void
}) {
  const [text, setText] = useState(toRupeesText(paise))
  const amount = text.trim() === "" ? 0 : parseRupees(text)
  return (
    <Input
      aria-label="Amount in rupees"
      inputMode="decimal"
      placeholder="₹50,000"
      value={text}
      aria-invalid={amount === null}
      onChange={(event) => {
        setText(event.target.value)
        const typed = event.target.value.trim()
        const next = typed === "" ? 0 : parseRupees(typed)
        if (next !== null) onChange(next)
      }}
      onBlur={() => amount === null && setText(toRupeesText(paise))}
    />
  )
}
