"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm } from "react-hook-form"
import { toast } from "sonner"
import { TextField } from "@/components/common/text-field"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SavePayProfileDocument, type PersonPayQuery } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import {
  profileSchema,
  type ProfileInput,
  type ProfileValues,
} from "@/shared/payroll/payroll.schema"
import { PayDialog } from "./pay-dialog"

const SWITCHES = [
  ["pf", "Member of PF"],
  ["pfOnAll", "PF on all wages, also above the limit"],
  ["pension", "Member of the pension fund (EPS)"],
  ["esi", "ESI while the wages are within the limit"],
  ["disabled", "Has the higher ESI limit for a disability"],
  ["professionalTax", "Pays professional tax"],
] as const

export function PayDetailsDialog({
  employee,
  profile,
  onClose,
}: {
  employee: { id: string; name: string }
  profile: PersonPayQuery["personPay"]["profile"]
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const { hasPan, panEnd, hasAccount, accountEnd, ...rest } = profile
  const form = useForm<ProfileInput, unknown, ProfileValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: { ...rest, pan: "", accountNumber: "" },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(SavePayProfileDocument, { at, employeeId: employee.id, values })
      toast.success("Details saved")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  const saved = (has: boolean, end: string) =>
    has ? `Saved, ends with ${end}. Leave it empty to keep it.` : undefined
  return (
    <PayDialog
      wide
      title={`Bank, tax and insurance of ${employee.name}`}
      description="The PAN and the account number are encrypted. Afterwards only their last four characters are shown."
      submitLabel="Save details"
      pending={isSubmitting}
      onSubmit={submit}
      onClose={onClose}
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <TextField
          label="Account number"
          inputMode="numeric"
          autoComplete="off"
          hint={saved(hasAccount, accountEnd)}
          registration={form.register("accountNumber")}
          error={errors.accountNumber}
        />
        <TextField
          label="IFSC"
          autoComplete="off"
          registration={form.register("ifsc")}
          error={errors.ifsc}
        />
        <TextField
          label="PAN"
          autoComplete="off"
          hint={saved(hasPan, panEnd)}
          registration={form.register("pan")}
          error={errors.pan}
        />
        <TextField
          label="UAN for PF"
          inputMode="numeric"
          autoComplete="off"
          registration={form.register("uan")}
          error={errors.uan}
        />
        <TextField
          label="ESI number"
          inputMode="numeric"
          autoComplete="off"
          registration={form.register("esiNumber")}
          error={errors.esiNumber}
        />
      </div>
      <div className="flex flex-col gap-3">
        {SWITCHES.map(([name, label]) => (
          <Controller
            key={name}
            control={form.control}
            name={name}
            render={({ field }) => (
              <Field orientation="horizontal">
                <Checkbox
                  id={name}
                  checked={field.value}
                  onCheckedChange={(checked) => field.onChange(checked === true)}
                />
                <FieldLabel htmlFor={name} className="font-normal">
                  {label}
                </FieldLabel>
              </Field>
            )}
          />
        ))}
      </div>
      <FieldError errors={[errors.root]} />
    </PayDialog>
  )
}
