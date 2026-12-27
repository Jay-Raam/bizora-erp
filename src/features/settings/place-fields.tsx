"use client"

import { Controller, type Control, type FieldErrors } from "react-hook-form"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useWorkspace } from "@/features/workspace/workspace-context"
import type { RolesQuery } from "@/graphql/generated/graphql"

const EVERY_BRANCH = "every"

export type RolePlace = { roleId: string; branchId: string | null }

/** Chooses a role and where it applies. */
export function PlaceFields({
  control,
  errors,
  roles,
  right,
}: {
  /** What the person does here: inviting somebody, or giving another role. */
  right: "team.add" | "team.edit"
  control: Control<RolePlace>
  errors: FieldErrors<RolePlace>
  roles: RolesQuery["roles"]
}) {
  const { openBranches, settings, canEverywhere } = useWorkspace()
  const places = openBranches.filter((branch) => settings.can(right, branch.slug))
  return (
    <>
      <Controller
        control={control}
        name="roleId"
        render={({ field }) => (
          <Field data-invalid={!!errors.roleId}>
            <FieldLabel htmlFor="role">Role</FieldLabel>
            <Select value={field.value} onValueChange={field.onChange}>
              <SelectTrigger id="role" className="w-full" aria-invalid={!!errors.roleId}>
                <SelectValue placeholder="Choose a role" />
              </SelectTrigger>
              <SelectContent>
                {roles.map((role) => (
                  <SelectItem key={role.id} value={role.id}>
                    {role.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldDescription>
              {roles.find((role) => role.id === field.value)?.description}
            </FieldDescription>
            <FieldError errors={[errors.roleId]} />
          </Field>
        )}
      />
      <Controller
        control={control}
        name="branchId"
        render={({ field }) => (
          <Field data-invalid={!!errors.branchId}>
            <FieldLabel htmlFor="branch">Where</FieldLabel>
            <Select
              value={field.value ?? EVERY_BRANCH}
              onValueChange={(value) =>
                field.onChange(value === EVERY_BRANCH ? null : value)
              }
            >
              <SelectTrigger id="branch" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {canEverywhere(right) && (
                  <SelectItem value={EVERY_BRANCH}>
                    All branches, and new ones too
                  </SelectItem>
                )}
                {places.map((branch) => (
                  <SelectItem key={branch.id} value={branch.id}>
                    {branch.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError errors={[errors.branchId]} />
          </Field>
        )}
      />
    </>
  )
}
