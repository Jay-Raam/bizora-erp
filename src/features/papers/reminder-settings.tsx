"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { LoadError } from "@/components/common/load-error"
import { SubmitButton } from "@/components/common/submit-button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ReminderSettingsDocument,
  SaveReminderSettingsDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import {
  describeReminderDay,
  REMINDER_DAYS,
  reminderSettingsSchema,
  type ReminderSettings,
} from "@/shared/documents/reminders"

/** When customers are asked for their money without anybody pressing a button. */
export function ReminderSettingsForm() {
  const { at } = useWorkspace().settings
  const query = useApi(ReminderSettingsDocument, { at })
  if (query.isPending) return <Skeleton className="h-40" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  return <ReminderForm saved={query.data.reminderSettings} />
}

function ReminderForm({ saved }: { saved: ReminderSettings }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const [values, setValues] = useState(saved)
  const change = (part: Partial<ReminderSettings>) => {
    setValues({ ...values, ...part })
    save.reset()
  }
  const save = useMutation({
    mutationFn: async () => {
      const checked = reminderSettingsSchema.safeParse(values)
      if (!checked.success) throw new Error(checked.error.issues[0].message)
      await callApi(SaveReminderSettingsDocument, { at, ...checked.data })
    },
    onSuccess: async () => {
      toast.success("Saved")
      await refresh()
    },
  })
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate()
      }}
    >
      <FieldGroup>
        <Field orientation="horizontal">
          <Switch
            id="reminders-active"
            checked={values.active}
            onCheckedChange={(active) => change({ active })}
          />
          <div>
            <FieldLabel htmlFor="reminders-active">
              Send reminders by themselves
            </FieldLabel>
            <FieldDescription>
              Once a day, by email, to customers with an email address. They go out in
              your name.
            </FieldDescription>
          </div>
        </Field>
        {values.active && (
          <>
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 text-sm font-medium">When</legend>
              {REMINDER_DAYS.map((day) => (
                <Field key={day} orientation="horizontal">
                  <Checkbox
                    id={`reminder-${day}`}
                    checked={values.days.includes(day)}
                    onCheckedChange={(on) =>
                      change({
                        days:
                          on === true
                            ? [...values.days, day]
                            : values.days.filter((other) => other !== day),
                      })
                    }
                  />
                  <FieldLabel htmlFor={`reminder-${day}`} className="font-normal">
                    {describeReminderDay(day)}
                  </FieldLabel>
                </Field>
              ))}
            </fieldset>
            <Field>
              <FieldLabel htmlFor="reminder-message">Add a message (optional)</FieldLabel>
              <Textarea
                id="reminder-message"
                rows={3}
                maxLength={500}
                value={values.message}
                onChange={(event) => change({ message: event.target.value })}
              />
            </Field>
          </>
        )}
        {save.isError && <FieldError>{messageOf(save.error)}</FieldError>}
        <SubmitButton size="default" className="self-start" pending={save.isPending}>
          Save reminders
        </SubmitButton>
      </FieldGroup>
    </form>
  )
}
