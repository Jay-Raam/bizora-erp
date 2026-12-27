"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"
import { SelectField } from "@/components/common/select-field"
import { TextField } from "@/components/common/text-field"
import { FieldError } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { AddPayExtraDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { addMonths, formatMonth, startOfMonth, todayInIndia } from "@/shared/dates"
import { EXTRA_KINDS } from "@/shared/payroll/extras"
import { extraSchema, type ExtraValues } from "@/shared/payroll/payroll.schema"
import { amountText } from "@/shared/typed-numbers"
import { PayDialog } from "./pay-dialog"

const schema = z
  .object({
    employeeId: z.string(),
    month: z.string(),
    kind: z.string(),
    label: z.string(),
    amount: amountText,
  })
  .pipe(extraSchema)

export function ExtraDialog({
  employee,
  onClose,
}: {
  employee: { id: string; name: string }
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const thisMonth = startOfMonth(todayInIndia())
  const months = [-2, -1, 0, 1, 2].map((step) => addMonths(thisMonth, step).slice(0, 7))
  const form = useForm<z.input<typeof schema>, unknown, ExtraValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      employeeId: employee.id,
      month: thisMonth.slice(0, 7),
      kind: "bonus",
      label: "",
      amount: "",
    },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(AddPayExtraDocument, { at, values })
      toast.success("Added")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <PayDialog
      title={`Once for ${employee.name}`}
      description="Pay or a deduction in one month only. It is in the payroll of that month."
      submitLabel="Add"
      pending={isSubmitting}
      onSubmit={submit}
      onClose={onClose}
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <SelectField
          control={form.control}
          name="kind"
          label="What"
          options={Object.entries(EXTRA_KINDS).map(([value, { label }]) => ({
            value,
            label,
          }))}
        />
        <SelectField
          control={form.control}
          name="month"
          label="Month"
          options={months.map((month) => ({ value: month, label: formatMonth(month) }))}
        />
      </div>
      <TextField
        label="Amount"
        inputMode="decimal"
        registration={form.register("amount")}
        error={errors.amount}
      />
      <TextField
        label="Text on the payslip"
        placeholder="Diwali bonus"
        hint="Leave empty for the usual word."
        registration={form.register("label")}
        error={errors.label}
      />
      <FieldError errors={[errors.root]} />
    </PayDialog>
  )
}
