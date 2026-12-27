"use client"

import { PlusIcon, XIcon } from "lucide-react"
import { Controller, useFormContext, useFormState } from "react-hook-form"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ColleaguesDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import type {
  ApprovalRuleValues,
  ApprovalStep,
  Approver,
} from "@/shared/approvals/approval.schema"
import { Choice } from "./choice"
import { useRoles } from "@/features/roles/use-roles"

/** Each choice as one text, such as "role:<id>", because a select holds only text. */
const toKey = (approver: Approver) =>
  approver.type === "role"
    ? `role:${approver.roleId}`
    : approver.type === "person"
      ? `person:${approver.userId}`
      : approver.type

function fromKey(key: string): Approver {
  const [type, id] = key.split(":")
  if (type === "role") return { type, roleId: id }
  if (type === "person") return { type, userId: id }
  return { type: type as "right" | "owner" | "manager" }
}

function useApproverOptions() {
  const { at } = useWorkspace().settings
  const roles = useRoles().data ?? []
  const people = useApi(ColleaguesDocument, { at }).data?.colleagues ?? []
  return [
    { value: "right", label: "Anyone who approves there" },
    { value: "manager", label: "The manager of who asks" },
    { value: "owner", label: "An owner" },
    ...roles.map((role) => ({ value: `role:${role.id}`, label: `Role: ${role.name}` })),
    ...people.map((person) => ({ value: `person:${person.id}`, label: person.name })),
  ]
}

export function StepFields({
  index,
  onRemove,
}: {
  index: number
  onRemove?: () => void
}) {
  const { control } = useFormContext<ApprovalRuleValues>()
  const errors = useFormState({ control }).errors.steps?.[index]
  return (
    <Controller
      control={control}
      name={`steps.${index}`}
      render={({ field }) => (
        <div
          className="flex flex-col gap-4 rounded-xl bg-muted p-4"
          role="group"
          aria-label={`Step ${index + 1}`}
        >
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold">Step {index + 1}</h4>
            {onRemove && (
              <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
                Remove
              </Button>
            )}
          </div>
          <Approvers step={field.value} onChange={field.onChange} />
          <TimeLimit step={field.value} index={index} onChange={field.onChange} />
          {errors && (
            <FieldError>
              {errors.timeLimit?.hours?.message ?? "Fill in this step, or remove it."}
            </FieldError>
          )}
        </div>
      )}
    />
  )
}

type StepProps = { step: ApprovalStep; onChange: (step: ApprovalStep) => void }

function Approvers({ step, onChange }: StepProps) {
  const options = useApproverOptions()
  const setApprover = (position: number, key: string) =>
    onChange({
      ...step,
      approvers: step.approvers.map((approver, other) =>
        other === position ? fromKey(key) : approver
      ),
    })
  return (
    <div className="flex flex-col gap-2">
      {step.approvers.map((approver, position) => (
        <div key={position} className="flex items-center gap-2">
          <Choice
            label={`Approver ${position + 1}`}
            value={toKey(approver)}
            options={options}
            onChange={(key) => setApprover(position, key)}
          />
          {step.approvers.length > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remove approver ${position + 1}`}
              onClick={() =>
                onChange({
                  ...step,
                  approvers: step.approvers.filter((_, other) => other !== position),
                })
              }
            >
              <XIcon />
            </Button>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-2.5"
          onClick={() =>
            onChange({ ...step, approvers: [...step.approvers, { type: "owner" }] })
          }
        >
          <PlusIcon /> Add approver
        </Button>
      </div>
      <Choice
        label="How many have to approve"
        value={step.needs}
        options={[
          { value: "one", label: "One of these people is enough" },
          { value: "all", label: "Every one of these people has to approve" },
        ]}
        onChange={(needs) => onChange({ ...step, needs: needs as "one" | "all" })}
      />
    </div>
  )
}

const DEFAULT_LIMIT = {
  hours: 24,
  then: { action: "escalate" as const, to: { type: "owner" as const } },
}

function TimeLimit({ step, index, onChange }: StepProps & { index: number }) {
  const options = useApproverOptions()
  const limit = step.timeLimit
  return (
    <div className="flex flex-col gap-3">
      <Field orientation="horizontal">
        <FieldLabel htmlFor={`limit-${index}`}>Time limit</FieldLabel>
        <Switch
          id={`limit-${index}`}
          checked={limit !== null}
          onCheckedChange={(on) =>
            onChange({ ...step, timeLimit: on ? DEFAULT_LIMIT : null })
          }
        />
      </Field>
      {limit && (
        <>
          <Field orientation="horizontal">
            <FieldLabel htmlFor={`hours-${index}`} className="font-normal">
              Hours to decide
            </FieldLabel>
            <Input
              id={`hours-${index}`}
              type="number"
              min={1}
              max={720}
              className="w-24 flex-none bg-background"
              value={Number.isNaN(limit.hours) ? "" : limit.hours}
              onChange={(event) =>
                onChange({
                  ...step,
                  timeLimit: { ...limit, hours: event.target.valueAsNumber },
                })
              }
            />
          </Field>
          <Choice
            label="When time runs out"
            value={limit.then.action === "expire" ? "expire" : toKey(limit.then.to)}
            options={[
              { value: "expire", label: "Then send it back" },
              ...options.map((option) => ({
                ...option,
                label: `Then pass on to: ${option.label}`,
              })),
            ]}
            onChange={(key) =>
              onChange({
                ...step,
                timeLimit: {
                  ...limit,
                  then:
                    key === "expire"
                      ? { action: "expire" }
                      : { action: "escalate", to: fromKey(key) },
                },
              })
            }
          />
        </>
      )}
    </div>
  )
}
