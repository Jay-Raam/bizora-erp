"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm } from "react-hook-form"
import { toast } from "sonner"
import { TextField } from "@/components/common/text-field"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import { PayDialog } from "@/features/payroll/pay-dialog"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SavePayComponentDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { componentSchema, type ComponentValues } from "@/shared/payroll/payroll.schema"
import type { Component } from "./payroll-settings"

export function ComponentDialog({
  component,
  onClose,
}: {
  component: Component | null
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const form = useForm<ComponentValues>({
    resolver: zodResolver(componentSchema),
    defaultValues: { name: component?.name ?? "", isWage: component?.isWage ?? false },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(SavePayComponentDocument, { at, id: component?.id ?? null, values })
      toast.success("Saved")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <PayDialog
      title={component ? `Edit ${component.name}` : "Add a part of the salary"}
      description="It counts for every payroll that is not finished yet."
      submitLabel="Save"
      pending={isSubmitting}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField label="Name" registration={form.register("name")} error={errors.name} />
      <Controller
        control={form.control}
        name="isWage"
        render={({ field }) => (
          <Field>
            <div className="flex items-center gap-3">
              <Switch
                id="isWage"
                checked={field.value}
                onCheckedChange={field.onChange}
              />
              <FieldLabel htmlFor="isWage">Counts as wages for PF and ESI</FieldLabel>
            </div>
            <FieldDescription>
              Basic and dearness allowance do. Rent allowance and conveyance do not.
            </FieldDescription>
          </Field>
        )}
      />
      <FieldError errors={[errors.root]} />
    </PayDialog>
  )
}
