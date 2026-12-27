"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { SelectField } from "@/components/common/select-field"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useBranchNote } from "@/features/workspace/branch-note"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { AddAccountDocument, UpdateAccountDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import {
  ACCOUNT_TYPE_LABELS,
  CASH_FLOW_LABELS,
  ACCOUNT_TYPE_NAMES,
  accountSchema,
  type AccountValues,
} from "@/shared/accounting/account.schema"
import type { AccountRow } from "./accounts-screen"

/** Adds an account, or changes the name and description of the one given. */
export function AccountDialog({
  account,
  onClose,
}: {
  account: AccountRow | null
  onClose: () => void
}) {
  // The branch being worked in gets a new account. See BranchNote.
  const { at } = useWorkspace()
  const branchNote = useBranchNote()
  const refresh = useRefresh()
  const form = useForm<AccountValues>({
    resolver: zodResolver(accountSchema),
    defaultValues: {
      code: account?.code ?? "",
      name: account?.name ?? "",
      type: account?.type ?? "expense",
      description: account?.description ?? "",
      holdsMoney: account?.holdsMoney ?? false,
      cashFlow: account?.cashFlow ?? "operating",
    },
  })
  const { errors, isSubmitting } = form.formState
  const type = useWatch({ control: form.control, name: "type" })

  const submit = form.handleSubmit(async (values) => {
    try {
      const { name, description, cashFlow } = values
      if (account)
        await callApi(UpdateAccountDocument, {
          at,
          id: account.id,
          name,
          description,
          cashFlow,
        })
      else await callApi(AddAccountDocument, { at, ...values })
      toast.success(account ? "Account saved" : "Account added")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{account ? `Edit ${account.name}` : "Add account"}</DialogTitle>
          <DialogDescription>
            {account
              ? "The code and type stay the same, because past entries depend on them."
              : branchNote}
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="flex flex-col gap-5">
          <div className="grid gap-5 sm:grid-cols-[7rem_1fr]">
            <TextField
              label="Code"
              readOnly={!!account}
              registration={form.register("code")}
              error={errors.code}
            />
            <TextField
              label="Name"
              registration={form.register("name")}
              error={errors.name}
            />
          </div>
          <Controller
            control={form.control}
            name="type"
            render={({ field }) => (
              <Field data-invalid={!!errors.type}>
                <FieldLabel htmlFor="type">Type</FieldLabel>
                <Select
                  value={field.value}
                  onValueChange={(value) => {
                    field.onChange(value)
                    form.setValue("holdsMoney", false)
                  }}
                  disabled={!!account}
                >
                  <SelectTrigger id="type" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ACCOUNT_TYPE_NAMES.map((type) => (
                      <SelectItem key={type} value={type}>
                        {ACCOUNT_TYPE_LABELS[type]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError errors={[errors.type]} />
              </Field>
            )}
          />
          <TextField
            label="Description"
            registration={form.register("description")}
            error={errors.description}
          />
          {["asset", "liability", "equity"].includes(type) && (
            <SelectField
              control={form.control}
              name="cashFlow"
              label="In the cash flow report"
              options={Object.entries(CASH_FLOW_LABELS).map(([value, label]) => ({
                value,
                label,
              }))}
            />
          )}
          {!account && type === "asset" && (
            <Controller
              control={form.control}
              name="holdsMoney"
              render={({ field }) => (
                <Field orientation="horizontal">
                  <Checkbox
                    id="holdsMoney"
                    checked={field.value}
                    onCheckedChange={(checked) => field.onChange(checked === true)}
                  />
                  <FieldLabel htmlFor="holdsMoney" className="font-normal">
                    This is a bank or cash account, for payments
                  </FieldLabel>
                </Field>
              )}
            />
          )}
          <FieldError errors={[errors.root]} />
          <DialogFooter>
            <SubmitButton size="default" pending={isSubmitting}>
              {account ? "Save changes" : "Add account"}
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
