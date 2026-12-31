"use client"

import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { SelectField } from "@/components/common/select-field"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  ApprovalNotice,
  useApprovalWhileTyping,
} from "@/features/approvals/record-approval"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AccountChoicesDocument,
  ClaimExpenseDocument,
  ExpenseCategoriesDocument,
  RecordExpenseDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { parseRupees } from "@/shared/money"
import { todayInIndia } from "@/shared/dates"
import { BILL_TYPES, sendBill } from "./bill"
import {
  claimFormSchema,
  expenseFormSchema,
  type ClaimFormInput,
  type ClaimValues,
  type ExpenseFormInput,
  type ExpenseValues,
} from "@/shared/trade/expense.schema"

/** The claim or expense is saved already when this fails, so it says where to try again. */
async function attach(organisation: string, id: string, file: File | null) {
  if (!file) return
  try {
    await sendBill(organisation, id, file)
  } catch (error) {
    toast.error(`${messageOf(error)} Add the bill from the list.`)
  }
}

function BillField({ onChange }: { onChange: (file: File | null) => void }) {
  return (
    <Field>
      <FieldLabel htmlFor="expense-bill">Photo or PDF of the bill (optional)</FieldLabel>
      <Input
        id="expense-bill"
        type="file"
        accept={BILL_TYPES}
        onChange={(event) => onChange(event.target.files?.[0] ?? null)}
      />
    </Field>
  )
}

function useCategories() {
  const { settings } = useWorkspace()
  const query = useApi(ExpenseCategoriesDocument, { at: settings.at })
  return (query.data?.expenseCategories ?? []).map((account) => ({
    value: account.id,
    label: account.name,
  }))
}

/** Money the business pays at once, such as tea, travel or a repair. */
export function RecordExpenseDialog({ onClose }: { onClose: () => void }) {
  const { settings, branch, openBranches } = useWorkspace()
  const branches = openBranches.filter((entry) => settings.can("expense.add", entry.slug))
  const categories = useCategories()
  const money = useApi(AccountChoicesDocument, { at: settings.at, purpose: "money" })
  const refresh = useRefresh()
  const [bill, setBill] = useState<File | null>(null)
  const form = useForm<ExpenseFormInput, unknown, ExpenseValues>({
    resolver: zodResolver(expenseFormSchema),
    defaultValues: {
      branchId: branch?.id ?? (branches.length === 1 ? branches[0].id : ""),
      date: todayInIndia(),
      accountId: "",
      amount: "",
      description: "",
      payee: "",
      paidFromId: "",
    },
  })
  const { control, register } = form
  const { errors, isSubmitting } = form.formState
  const [branchId, typed] = useWatch({ control, name: ["branchId", "amount"] })
  const levels = useApprovalWhileTyping({
    kind: "expense",
    branchId,
    amount: parseRupees(typed),
  })

  const submit = form.handleSubmit(async (values) => {
    try {
      const { recordExpense } = await callApi(RecordExpenseDocument, {
        at: settings.at,
        values,
      })
      toast.success(
        recordExpense.status === "approval" ? "Sent for approval" : "Expense recorded"
      )
      await attach(settings.at.organisation, recordExpense.id, bill)
      await refresh()
      onClose()
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Record an expense</DialogTitle>
          <DialogDescription>
            For money already paid. To claim GST credit, enter it as a bill instead.
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex flex-col gap-5">
          <FieldGroup>
            {(!branch || branches.length !== 1) && (
              <SelectField
                control={control}
                name="branchId"
                label="Branch"
                placeholder="Choose a branch"
                options={branches.map((entry) => ({
                  value: entry.id,
                  label: entry.name,
                }))}
              />
            )}
            <TextField
              label="Date"
              type="date"
              registration={register("date")}
              error={errors.date}
            />
            <SelectField
              control={control}
              name="accountId"
              label="What it was for"
              options={categories}
            />
            <TextField
              label="Amount (₹)"
              inputMode="decimal"
              autoComplete="off"
              registration={register("amount")}
              error={errors.amount}
            />
            <TextField
              label="Details"
              placeholder="Auto fare to the bank"
              registration={register("description")}
              error={errors.description}
            />
            <TextField
              label="Paid to (optional)"
              registration={register("payee")}
              error={errors.payee}
            />
            <SelectField
              control={control}
              name="paidFromId"
              label="Paid from"
              options={(money.data?.accountChoices ?? []).map((account) => ({
                value: account.id,
                label: account.name,
              }))}
            />
            <BillField onChange={setBill} />
          </FieldGroup>
          <ApprovalNotice levels={levels} />
          <FieldError errors={[errors.root]} />
          <DialogFooter>
            <SubmitButton pending={isSubmitting}>
              {levels.length > 0 ? "Send for approval" : "Record it"}
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** An employee asks to be paid back. */
export function ClaimExpenseDialog({ onClose }: { onClose: () => void }) {
  const { settings } = useWorkspace()
  const categories = useCategories()
  const refresh = useRefresh()
  const [bill, setBill] = useState<File | null>(null)
  const form = useForm<ClaimFormInput, unknown, ClaimValues>({
    resolver: zodResolver(claimFormSchema),
    defaultValues: {
      date: todayInIndia(),
      accountId: "",
      amount: "",
      description: "",
    },
  })
  const { control, register } = form
  const { errors, isSubmitting } = form.formState

  const submit = form.handleSubmit(async (values) => {
    try {
      const { claimExpense } = await callApi(ClaimExpenseDocument, {
        at: settings.at,
        values,
      })
      toast.success("Claim sent")
      await attach(settings.at.organisation, claimExpense.id, bill)
      await refresh()
      onClose()
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Claim an expense</DialogTitle>
          <DialogDescription>
            Money you spent for work. Attach the bill if you have it.
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex flex-col gap-5">
          <FieldGroup>
            <TextField
              label="Date"
              type="date"
              registration={register("date")}
              error={errors.date}
            />
            <SelectField
              control={control}
              name="accountId"
              label="What it was for"
              options={categories}
            />
            <TextField
              label="Amount (₹)"
              inputMode="decimal"
              autoComplete="off"
              registration={register("amount")}
              error={errors.amount}
            />
            <TextField
              label="Details"
              placeholder="Bus to the Salem customer"
              registration={register("description")}
              error={errors.description}
            />
            <BillField onChange={setBill} />
          </FieldGroup>
          <FieldError errors={[errors.root]} />
          <DialogFooter>
            <SubmitButton pending={isSubmitting}>Send claim</SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
