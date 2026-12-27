"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm } from "react-hook-form"
import { toast } from "sonner"
import { TextField } from "@/components/common/text-field"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SaveShiftDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { toClock } from "@/shared/people/clock"
import {
  shiftFormSchema,
  type ShiftInput,
  type ShiftValues,
} from "@/shared/people/people.schema"
import type { Shift } from "./people-settings"
import { SetupDialog } from "./setup-dialog"
import { WEEKDAYS } from "./weekdays"

export function ShiftDialog({
  shift,
  onClose,
}: {
  shift: Shift | null
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const form = useForm<ShiftInput, unknown, ShiftValues>({
    resolver: zodResolver(shiftFormSchema),
    defaultValues: {
      name: shift?.name ?? "",
      startsAt: toClock(shift?.startsAt ?? 570),
      endsAt: toClock(shift?.endsAt ?? 1110),
      breakMinutes: String(shift?.breakMinutes ?? 60),
      graceMinutes: String(shift?.graceMinutes ?? 10),
      fullDayMinutes: String(shift?.fullDayMinutes ?? 450),
      halfDayMinutes: String(shift?.halfDayMinutes ?? 225),
      offDays: (shift?.offDays ?? [0]).map(String),
    },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(SaveShiftDocument, { at, id: shift?.id ?? null, values })
      toast.success("Working time saved")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  const minutes = (name: keyof ShiftInput, label: string, hint: string) => (
    <TextField
      label={label}
      hint={hint}
      inputMode="numeric"
      registration={form.register(name)}
      error={errors[name] as { type: string; message?: string } | undefined}
    />
  )
  return (
    <SetupDialog
      title={shift ? `Edit ${shift.name}` : "Add working time"}
      description="A shift that ends earlier than it starts goes over midnight."
      submitLabel="Save working time"
      pending={isSubmitting}
      onSubmit={submit}
      onClose={onClose}
    >
      <TextField label="Name" registration={form.register("name")} error={errors.name} />
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label="Starts"
          type="time"
          registration={form.register("startsAt")}
          error={errors.startsAt}
        />
        <TextField
          label="Ends"
          type="time"
          registration={form.register("endsAt")}
          error={errors.endsAt}
        />
        {minutes("breakMinutes", "Break", "Minutes")}
        {minutes("graceMinutes", "Late after", "Minutes")}
        {minutes("fullDayMinutes", "Full day from", "Minutes worked")}
        {minutes("halfDayMinutes", "Half day from", "Minutes worked")}
      </div>
      <Controller
        control={form.control}
        name="offDays"
        render={({ field }) => (
          <Field data-invalid={!!errors.offDays}>
            <FieldLabel>Days off</FieldLabel>
            <ToggleGroup
              type="multiple"
              variant="outline"
              spacing={1}
              className="w-full flex-wrap"
              aria-label="Days off"
              value={field.value}
              onValueChange={field.onChange}
            >
              {WEEKDAYS.map((day, index) => (
                <ToggleGroupItem key={day} value={String(index)}>
                  {day}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <FieldError errors={[errors.offDays as { message?: string } | undefined]} />
          </Field>
        )}
      />
      <FieldError errors={[errors.root]} />
    </SetupDialog>
  )
}
