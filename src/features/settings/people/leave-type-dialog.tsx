"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { SelectField } from "@/components/common/select-field"
import { TextField } from "@/components/common/text-field"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SaveLeaveTypeDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import {
  leaveTypeFormSchema,
  type LeaveTypeInput,
  type LeaveTypeValues,
} from "@/shared/people/people.schema"
import type { LeaveType } from "./people-settings"
import { SetupDialog } from "./setup-dialog"

export function LeaveTypeDialog({
  leaveType,
  onClose,
}: {
  leaveType: LeaveType | null
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const form = useForm<LeaveTypeInput, unknown, LeaveTypeValues>({
    resolver: zodResolver(leaveTypeFormSchema),
    defaultValues: {
      name: leaveType?.name ?? "",
      paid: leaveType?.paid ?? true,
      perYear: String((leaveType?.perYear ?? 24) / 2),
      given: leaveType?.given ?? "yearly",
      carryMax: String((leaveType?.carryMax ?? 0) / 2),
    },
  })
  const { errors, isSubmitting } = form.formState
  const paid = useWatch({ control: form.control, name: "paid" })
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(SaveLeaveTypeDocument, { at, id: leaveType?.id ?? null, values })
      toast.success("Kind of leave saved")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <SetupDialog
      title={leaveType ? `Edit ${leaveType.name}` : "Add kind of leave"}
      description="Leave that was given already stays. New numbers count from the next time."
      submitLabel="Save kind of leave"
      pending={isSubmitting}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField label="Name" registration={form.register("name")} error={errors.name} />
      {!leaveType && (
        <Controller
          control={form.control}
          name="paid"
          render={({ field }) => (
            <Field orientation="horizontal">
              <FieldLabel htmlFor="paid">Paid leave</FieldLabel>
              <Switch id="paid" checked={field.value} onCheckedChange={field.onChange} />
            </Field>
          )}
        />
      )}
      {paid && (
        <>
          <div className="grid grid-cols-2 items-start gap-4">
            <TextField
              label="Days a year"
              inputMode="decimal"
              registration={form.register("perYear")}
              error={errors.perYear}
            />
            <TextField
              label="Goes along at most"
              hint="Days into the next year"
              inputMode="decimal"
              registration={form.register("carryMax")}
              error={errors.carryMax}
            />
          </div>
          <SelectField
            control={form.control}
            name="given"
            label="Given"
            options={[
              { value: "yearly", label: "All in January" },
              { value: "monthly", label: "A part every month" },
            ]}
          />
        </>
      )}
      <FieldError errors={[errors.root]} />
    </SetupDialog>
  )
}
