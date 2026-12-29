"use client"

import { useState } from "react"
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
          aria-label={`Level ${index + 1}`}
        >
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold">Level {index + 1}</h4>
            {onRemove && (
              <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
                Remove
              </Button>
            )}
          </div>
          <Approvers step={field.value} onChange={field.onChange} />
          <Field>
            <FieldLabel htmlFor={`note-${index}`} className="font-normal">
              What to check
            </FieldLabel>
            <Input
              id={`note-${index}`}
              maxLength={300}
              className="bg-background"
              placeholder="Compare the rate with the order"
              value={field.value.note ?? ""}
              onChange={(event) =>
                field.onChange({ ...field.value, note: event.target.value })
              }
            />
          </Field>
          <TimeLimit step={field.value} index={index} onChange={field.onChange} />
          {errors && (
            <FieldError>
              {errors.timeLimit?.minutes?.message ?? "Fill in this level, or remove it."}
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
  minutes: 24 * 60,
  then: { action: "lock" as const },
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
          <TimeBoxes
            index={index}
            minutes={limit.minutes}
            onChange={(minutes) =>
              onChange({ ...step, timeLimit: { ...limit, minutes } })
            }
          />
          <Choice
            label="When time runs out"
            value={
              limit.then.action === "escalate" ? toKey(limit.then.to) : limit.then.action
            }
            options={[
              { value: "lock", label: "Then close it until it is unlocked" },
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
                    key === "expire" || key === "lock"
                      ? { action: key }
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

const PARTS = [
  { label: "Days", minutes: 24 * 60 },
  { label: "Hours", minutes: 60 },
  { label: "Minutes", minutes: 1 },
]

/** Keeps each box as it was typed, and hands on the whole time in minutes. */
function TimeBoxes({
  index,
  minutes,
  onChange,
}: {
  index: number
  minutes: number
  onChange: (minutes: number) => void
}) {
  const [boxes, setBoxes] = useState(() => {
    let rest = minutes
    return PARTS.map((part) => {
      const count = Math.floor(rest / part.minutes)
      rest -= count * part.minutes
      return count === 0 ? "" : String(count)
    })
  })
  return (
    <div className="grid grid-cols-3 gap-2">
      {PARTS.map((part, position) => (
        <Field key={part.label} className="gap-1.5">
          <FieldLabel htmlFor={`${part.label}-${index}`} className="font-normal">
            {part.label}
          </FieldLabel>
          <Input
            id={`${part.label}-${index}`}
            type="number"
            min={0}
            inputMode="numeric"
            className="bg-background"
            value={boxes[position]}
            onChange={(event) => {
              const next = boxes.with(position, event.target.value)
              setBoxes(next)
              onChange(
                next.reduce(
                  (sum, box, place) => sum + (Number(box) || 0) * PARTS[place].minutes,
                  0
                )
              )
            }}
          />
        </Field>
      ))}
    </div>
  )
}
