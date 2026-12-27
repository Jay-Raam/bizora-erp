"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SaveDepartmentDocument } from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useRefresh } from "@/lib/use-change"
import type { Department } from "./people-settings"
import { SetupDialog } from "./setup-dialog"

export function DepartmentDialog({
  department,
  onClose,
}: {
  department: Department | null
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const [name, setName] = useState(department?.name ?? "")
  const save = useMutation({
    mutationFn: () =>
      callApi(SaveDepartmentDocument, { at, id: department?.id ?? null, name }),
    onSuccess: async () => {
      toast.success("Department saved")
      onClose()
      await refresh()
    },
  })
  return (
    <SetupDialog
      title={department ? "Rename department" : "Add department"}
      description="People are put into it on their own page."
      submitLabel="Save department"
      pending={save.isPending}
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate()
      }}
      onClose={onClose}
    >
      <Field data-invalid={save.isError}>
        <FieldLabel htmlFor="department">Name</FieldLabel>
        <Input
          id="department"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        {save.isError && <FieldError>{messageOf(save.error)}</FieldError>}
      </Field>
    </SetupDialog>
  )
}
