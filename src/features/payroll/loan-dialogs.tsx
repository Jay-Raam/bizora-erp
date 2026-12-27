"use client"

import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useMutation } from "@tanstack/react-query"
import { Controller, useForm } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"
import { TextField } from "@/components/common/text-field"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  GiveStaffLoanDocument,
  ReceiveStaffLoanDocument,
  type PersonPayQuery,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { todayInIndia } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { loanSchema, type LoanValues } from "@/shared/payroll/payroll.schema"
import { amountText } from "@/shared/typed-numbers"
import { MoneyAccountField } from "./money-account-field"
import { PayDialog } from "./pay-dialog"

const schema = z
  .object({
    employeeId: z.string(),
    givenOn: z.string(),
    amount: amountText,
    monthly: amountText,
    accountId: z.string(),
    note: z.string(),
  })
  .pipe(loanSchema)

export function GiveLoanDialog({
  employee,
  onClose,
}: {
  employee: { id: string; name: string }
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const form = useForm<z.input<typeof schema>, unknown, LoanValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      employeeId: employee.id,
      givenOn: todayInIndia(),
      amount: "",
      monthly: "",
      accountId: "",
      note: "",
    },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(GiveStaffLoanDocument, { at, values })
      toast.success("Loan recorded")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <PayDialog
      title={`Loan to ${employee.name}`}
      description="Record it when the money was given. It is posted to the books, and comes back from the pay each month."
      submitLabel="Record loan"
      pending={isSubmitting}
      onSubmit={submit}
      onClose={onClose}
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <TextField
          label="Amount"
          inputMode="decimal"
          registration={form.register("amount")}
          error={errors.amount}
        />
        <TextField
          label="Back each month"
          inputMode="decimal"
          registration={form.register("monthly")}
          error={errors.monthly}
        />
        <TextField
          label="Given on"
          type="date"
          registration={form.register("givenOn")}
          error={errors.givenOn}
        />
        <Controller
          control={form.control}
          name="accountId"
          render={({ field }) => (
            <MoneyAccountField
              label="Paid from"
              value={field.value}
              onChange={field.onChange}
            />
          )}
        />
      </div>
      <TextField label="Note" registration={form.register("note")} error={errors.note} />
      <FieldError errors={[errors.root]} />
    </PayDialog>
  )
}

export function ReceiveLoanDialog({
  loan,
  onClose,
}: {
  loan: PersonPayQuery["personPay"]["loans"][number]
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const [date, setDate] = useState(todayInIndia())
  const [accountId, setAccountId] = useState("")
  const save = useMutation({
    mutationFn: () =>
      callApi(ReceiveStaffLoanDocument, { at, id: loan.id, date, accountId }),
    onSuccess: async () => {
      toast.success("Loan paid back")
      onClose()
      await refresh()
    },
  })
  return (
    <PayDialog
      title="Loan paid back at once"
      description={`The open ${formatMoney(loan.left)} came back, and not from the pay.`}
      submitLabel="Record it"
      pending={save.isPending}
      onSubmit={(event) => {
        event.preventDefault()
        save.mutate()
      }}
      onClose={onClose}
    >
      <div className="grid grid-cols-2 items-start gap-4">
        <Field>
          <FieldLabel htmlFor="back-on">On</FieldLabel>
          <Input
            id="back-on"
            type="date"
            max={todayInIndia()}
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </Field>
        <MoneyAccountField
          label="Received in"
          value={accountId}
          onChange={setAccountId}
        />
      </div>
      {save.isError && <FieldError>{messageOf(save.error)}</FieldError>}
    </PayDialog>
  )
}
