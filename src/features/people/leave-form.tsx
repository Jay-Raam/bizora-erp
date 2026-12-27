"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { SelectField } from "@/components/common/select-field"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { FieldError } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AskForLeaveDocument,
  EnterLeaveDocument,
  type LeaveBalancesQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { todayInIndia } from "@/shared/dates"
import { formatDays } from "@/shared/people/half-days"
import { leaveSchema, type LeaveValues } from "@/shared/people/people.schema"

export type Balance = LeaveBalancesQuery["leaveBalances"][number]

/** Asks for one's own leave, or enters it for the given employee. */
export function LeaveForm({
  balances,
  employee,
  isLeaving = false,
  onDone,
}: {
  balances: Balance[]
  employee?: { id: string; name: string }
  /** The next page is on its way, so nothing can be sent again. */
  isLeaving?: boolean
  onDone: () => void
}) {
  const { settings } = useWorkspace()
  const { at } = settings
  const refresh = useRefresh()
  const today = todayInIndia()
  const form = useForm<LeaveValues>({
    resolver: zodResolver(leaveSchema),
    defaultValues: {
      leaveTypeId: balances.find((balance) => balance.left > 0)?.leaveTypeId ?? "",
      from: today,
      to: today,
      part: "whole",
      reason: "",
    },
  })
  const { errors, isSubmitting } = form.formState
  const [from, to] = useWatch({ control: form.control, name: ["from", "to"] })

  const submit = form.handleSubmit(async (values) => {
    try {
      const status = employee
        ? (await callApi(EnterLeaveDocument, { at, employeeId: employee.id, values }))
            .enterLeave.status
        : (await callApi(AskForLeaveDocument, { at, values })).askForLeave.status
      toast.success(status === "approval" ? "Sent to be approved" : "Leave entered")
      onDone()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-5">
      <SelectField
        control={form.control}
        name="leaveTypeId"
        label="Kind of leave"
        options={balances.map((balance) => ({
          value: balance.leaveTypeId,
          label: balance.paid
            ? `${balance.name}, ${formatDays(balance.left)} left`
            : balance.name,
        }))}
      />
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label="First day"
          type="date"
          registration={form.register("from", {
            // Most leave is one day, so the last day comes along.
            onChange: (event) => {
              if (form.getValues("to") < event.target.value)
                form.setValue("to", event.target.value)
            },
          })}
          error={errors.from}
        />
        <TextField
          label="Last day"
          type="date"
          registration={form.register("to")}
          error={errors.to}
        />
      </div>
      {from === to && (
        <SelectField
          control={form.control}
          name="part"
          label="How long"
          options={[
            { value: "whole", label: "The whole day" },
            { value: "first", label: "The first half" },
            { value: "second", label: "The second half" },
          ]}
        />
      )}
      <TextField
        label="Reason"
        registration={form.register("reason")}
        error={errors.reason}
      />
      <FieldError errors={[errors.root]} />

      <SubmitButton
        size="default"
        pending={isSubmitting || isLeaving}
        className="sm:self-end"
      >
        {employee ? "Enter leave" : "Ask for leave"}
      </SubmitButton>
    </form>
  )
}
