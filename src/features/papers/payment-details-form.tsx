"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { FieldError, FieldGroup } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SavePaymentDetailsDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import {
  paymentDetailsSchema,
  type PaymentDetails,
} from "@/shared/documents/document-settings.schema"

/** Where customers pay to. In the settings, and in the export window when it is still missing. */
export function PaymentDetailsForm({
  payment,
  onSaved,
}: {
  payment: PaymentDetails
  onSaved?: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const form = useForm({
    resolver: zodResolver(paymentDetailsSchema),
    defaultValues: payment,
  })
  const { errors, isSubmitting, isDirty } = form.formState
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(SavePaymentDetailsDocument, { at, values })
      toast.success("Payment details saved")
      form.reset(values)
      await refresh()
      onSaved?.()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <form
      noValidate
      onSubmit={(event) => {
        // It can stand inside another window, whose own form must not be sent.
        event.stopPropagation()
        void submit(event)
      }}
    >
      <FieldGroup>
        <div className="grid gap-5 sm:grid-cols-2">
          <TextField
            label="Name of the account"
            registration={form.register("accountName")}
            error={errors.accountName}
          />
          <TextField
            label="Bank"
            registration={form.register("bankName")}
            error={errors.bankName}
          />
          <TextField
            label="Account number"
            inputMode="numeric"
            autoComplete="off"
            registration={form.register("accountNumber")}
            error={errors.accountNumber}
          />
          <TextField
            label="IFSC"
            autoComplete="off"
            className="[&_input]:uppercase"
            registration={form.register("ifsc")}
            error={errors.ifsc}
          />
        </div>
        <TextField
          label="UPI"
          placeholder="name@bank"
          autoComplete="off"
          hint="Enter the bank account, the UPI address, or both."
          registration={form.register("upi")}
          error={errors.upi}
        />
        <FieldError errors={[errors.root]} />
        <SubmitButton
          size="default"
          className="self-start"
          pending={isSubmitting}
          disabled={!isDirty || isSubmitting}
        >
          Save payment details
        </SubmitButton>
      </FieldGroup>
    </form>
  )
}
