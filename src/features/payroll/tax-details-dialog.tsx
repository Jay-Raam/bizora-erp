"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { SelectField } from "@/components/common/select-field"
import { TextField } from "@/components/common/text-field"
import { FieldError } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  SaveTaxDeclarationDocument,
  type PersonPayQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { toRupeesText } from "@/shared/money"
import {
  declarationFormSchema,
  TAX_REGIMES,
  type DeclarationInput,
  type DeclarationValues,
} from "@/shared/payroll/payroll.schema"
import { PayDialog } from "./pay-dialog"

export function TaxDetailsDialog({
  employee,
  declaration,
  onClose,
}: {
  employee: { id: string; name: string }
  declaration: PersonPayQuery["personPay"]["declaration"]
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const form = useForm<DeclarationInput, unknown, DeclarationValues>({
    resolver: zodResolver(declarationFormSchema),
    defaultValues: {
      regime: declaration.regime,
      deductions: toRupeesText(declaration.deductions),
      earlierIncome: toRupeesText(declaration.earlierIncome),
      earlierTax: toRupeesText(declaration.earlierTax),
    },
  })
  const { errors, isSubmitting } = form.formState
  const regime = useWatch({ control: form.control, name: "regime" })
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(SaveTaxDeclarationDocument, { at, employeeId: employee.id, values })
      toast.success("Tax details saved")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <PayDialog
      title={`Income tax of ${employee.name}`}
      description={`For the financial year ${declaration.year}. It counts from the next payroll.`}
      submitLabel="Save tax details"
      pending={isSubmitting}
      onSubmit={submit}
      onClose={onClose}
    >
      <SelectField
        control={form.control}
        name="regime"
        label="Which rules"
        hint="The new rules hold unless the employee asks for the old ones."
        options={Object.entries(TAX_REGIMES).map(([value, label]) => ({ value, label }))}
      />
      {regime === "old" && (
        <TextField
          label="Deductions in this year"
          hint="Everything you have seen proof of: rent, savings, insurance, home loan."
          inputMode="decimal"
          registration={form.register("deductions")}
          error={errors.deductions}
        />
      )}
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <TextField
          label="Earned earlier this year"
          hint="Taxable pay from before the first payroll here, also from another employer."
          inputMode="decimal"
          registration={form.register("earlierIncome")}
          error={errors.earlierIncome}
        />
        <TextField
          label="Tax taken off for it"
          inputMode="decimal"
          registration={form.register("earlierTax")}
          error={errors.earlierTax}
        />
      </div>
      <FieldError errors={[errors.root]} />
    </PayDialog>
  )
}
