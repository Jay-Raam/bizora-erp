"use client"

import { useState } from "react"
import { SubmitButton } from "@/components/common/submit-button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SetEmployeeFieldsDocument } from "@/graphql/generated/graphql"
import { useChange } from "@/lib/use-change"
import { FIELD_GROUPS } from "@/shared/people/extra-fields"

/** Which optional details are asked for about employees. */
export function EmployeeFields({
  asked,
  chosenBefore,
}: {
  asked: string[]
  /** False until somebody saved a choice, also the choice of none. */
  chosenBefore: boolean
}) {
  const { settings, canEverywhere } = useWorkspace()
  const editable = canEverywhere("organisation.edit")
  const [chosen, setChosen] = useState(asked)
  const save = useChange(SetEmployeeFieldsDocument, "Saved")
  const isSame =
    chosen.length === asked.length && chosen.every((key) => asked.includes(key))

  return (
    <form
      className="flex max-w-3xl flex-col gap-8"
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate({ at: settings.at, keys: chosen })
      }}
    >
      <p className="text-sm text-muted-foreground">
        Ticked details are asked for on each employee. They are stored encrypted, and only
        HR and the person see them. Unticking one hides it and keeps what was filled in.
      </p>
      {FIELD_GROUPS.map((group) => (
        <FieldSet key={group.title}>
          <FieldLegend>{group.title}</FieldLegend>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {group.fields.map((field) => (
              <Field key={field.key} orientation="horizontal">
                <Checkbox
                  id={`ask-${field.key}`}
                  checked={chosen.includes(field.key)}
                  disabled={!editable}
                  onCheckedChange={(checked) =>
                    setChosen((keys) =>
                      checked === true
                        ? [...keys, field.key]
                        : keys.filter((key) => key !== field.key)
                    )
                  }
                />
                <FieldLabel htmlFor={`ask-${field.key}`} className="font-normal">
                  {field.label}
                </FieldLabel>
              </Field>
            ))}
          </div>
        </FieldSet>
      ))}
      {editable && (
        <SubmitButton
          size="default"
          className="self-start"
          pending={save.isPending}
          disabled={(isSame && chosenBefore) || save.isPending}
        >
          Save changes
        </SubmitButton>
      )}
    </form>
  )
}
