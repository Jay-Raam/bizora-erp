"use client"

import { Controller, useFormContext, useFormState } from "react-hook-form"
import { SelectField } from "@/components/common/select-field"
import { TextField } from "@/components/common/text-field"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { PeopleSetupDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { EmployeeSelect } from "./employee-select"
import type { PickedPosting } from "./posting-values"

/** Branch, department, job and manager. Works inside any form that holds these four. */
export function PostingFields() {
  const { settings, openBranches } = useWorkspace()
  const { control, register } = useFormContext<PickedPosting>()
  const { errors } = useFormState({ control })
  const setup = useApi(PeopleSetupDocument, { at: settings.at })
  const branches = openBranches.filter((branch) =>
    settings.can("employee.edit", branch.slug)
  )
  return (
    <>
      <SelectField
        control={control}
        name="branchId"
        label="Branch"
        placeholder="Choose a branch"
        options={branches.map((branch) => ({ value: branch.id, label: branch.name }))}
      />
      <TextField
        label="Job title"
        placeholder="Sales executive"
        registration={register("jobTitle")}
        error={errors.jobTitle}
      />
      <SelectField
        control={control}
        name="department"
        label="Department"
        options={[
          { value: "none", label: "None" },
          ...(setup.data?.peopleSetup.departments ?? []).map((department) => ({
            value: department.id,
            label: department.name,
          })),
        ]}
      />
      <ManagerField />
    </>
  )
}

function ManagerField() {
  const { control } = useFormContext<PickedPosting>()
  const { errors } = useFormState({ control })
  const error = errors.manager as { message?: string } | undefined
  return (
    <Controller
      control={control}
      name="manager"
      render={({ field }) => (
        <Field data-invalid={!!error}>
          <FieldLabel htmlFor="manager">Reports to</FieldLabel>
          <EmployeeSelect
            id="manager"
            value={field.value}
            onChange={field.onChange}
            invalid={!!error}
          />
          <FieldDescription>Decides about their leave and corrections.</FieldDescription>
          <FieldError errors={[error]} />
        </Field>
      )}
    />
  )
}
