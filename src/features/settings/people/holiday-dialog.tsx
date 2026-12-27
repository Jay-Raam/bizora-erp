"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { SelectField } from "@/components/common/select-field"
import { TextField } from "@/components/common/text-field"
import { FieldError } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { AddHolidayDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import {
  holidayFormSchema,
  type HolidayInput,
  type HolidayValues,
} from "@/shared/people/people.schema"
import { SetupDialog } from "./setup-dialog"

export function HolidayDialog({ onClose }: { onClose: () => void }) {
  const { settings, openBranches } = useWorkspace()
  const refresh = useRefresh()
  const form = useForm<HolidayInput, unknown, HolidayValues>({
    resolver: zodResolver(holidayFormSchema),
    defaultValues: { date: "", name: "", branchId: "all" },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(AddHolidayDocument, { at: settings.at, values })
      toast.success("Holiday added")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <SetupDialog
      title="Add holiday"
      description="Nobody needs to check in on this day."
      submitLabel="Add holiday"
      pending={isSubmitting}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField
        label="Name"
        placeholder="Pongal"
        registration={form.register("name")}
        error={errors.name}
      />
      <TextField
        label="Day"
        type="date"
        registration={form.register("date")}
        error={errors.date}
      />
      <SelectField
        control={form.control}
        name="branchId"
        label="Where"
        options={[
          { value: "all", label: "All branches" },
          ...openBranches.map((branch) => ({ value: branch.id, label: branch.name })),
        ]}
      />
      <FieldError errors={[errors.root]} />
    </SetupDialog>
  )
}
