"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"
import { SelectField } from "@/components/common/select-field"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SavePaySettingsDocument, type PaySetupQuery } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { stateName } from "@/shared/india"
import {
  paySettingsSchema,
  type PaySettingsValues,
} from "@/shared/payroll/payroll.schema"
import type { Rule } from "./payroll-settings"

/** A select cannot be empty, so a branch without professional tax says "none". */
const NONE = "none"
const schema = z
  .object({
    pfOn: z.boolean(),
    pfCode: z.string(),
    esiOn: z.boolean(),
    esiCode: z.string(),
    taxOn: z.boolean(),
    tan: z.string(),
    overtimePercent: z.string().transform(Number),
    taxPlaces: z
      .array(z.object({ branchId: z.string(), place: z.string() }))
      .transform((places) => places.filter((entry) => entry.place !== NONE)),
  })
  .pipe(paySettingsSchema)

export function GeneralForm({
  settings,
  rules,
}: {
  settings: NonNullable<PaySetupQuery["paySetup"]["settings"]> | null
  rules: Rule[]
}) {
  const { settings: place, openBranches } = useWorkspace()
  const refresh = useRefresh()
  const places = [
    ...new Set(rules.filter((rule) => rule.kind === "pt").map((rule) => rule.place)),
  ]
  const form = useForm<z.input<typeof schema>, unknown, PaySettingsValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      pfOn: settings?.pfOn ?? false,
      pfCode: settings?.pfCode ?? "",
      esiOn: settings?.esiOn ?? false,
      esiCode: settings?.esiCode ?? "",
      taxOn: settings?.taxOn ?? false,
      tan: settings?.tan ?? "",
      overtimePercent: String(settings?.overtimePercent ?? 0),
      taxPlaces: openBranches.map((branch) => ({
        branchId: branch.id,
        place: settings
          ? (settings.taxPlaces.find((entry) => entry.branchId === branch.id)?.place ??
            NONE)
          : (places.find((name) => name.startsWith(stateName(branch.stateCode))) ?? NONE),
      })),
    },
  })
  const { errors, isSubmitting } = form.formState
  const [pfOn, esiOn, taxOn] = useWatch({
    control: form.control,
    name: ["pfOn", "esiOn", "taxOn"],
  })
  const submit = form.handleSubmit(async (values) => {
    try {
      await callApi(SavePaySettingsDocument, { at: place.at, values })
      toast.success("Payroll settings saved")
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  const onOff = (name: "pfOn" | "esiOn" | "taxOn", label: string) => (
    <Controller
      control={form.control}
      name={name}
      render={({ field }) => (
        <Field orientation="horizontal" className="sm:h-full sm:items-center">
          <Switch id={name} checked={field.value} onCheckedChange={field.onChange} />
          <FieldLabel htmlFor={name}>{label}</FieldLabel>
        </Field>
      )}
    />
  )
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-6">
      <h2 className="text-lg font-semibold tracking-tight">What the company has</h2>
      <div className="grid items-start gap-x-6 gap-y-5 sm:grid-cols-2">
        {onOff("pfOn", "Registered for PF")}
        {pfOn ? (
          <TextField
            label="PF establishment code"
            registration={form.register("pfCode")}
            error={errors.pfCode}
          />
        ) : (
          <div className="hidden sm:block" />
        )}
        {onOff("esiOn", "Registered for ESI")}
        {esiOn ? (
          <TextField
            label="ESI employer code"
            registration={form.register("esiCode")}
            error={errors.esiCode}
          />
        ) : (
          <div className="hidden sm:block" />
        )}
        {onOff("taxOn", "Takes income tax off salaries")}
        {taxOn ? (
          <TextField
            label="TAN"
            placeholder="CHEA12345B"
            registration={form.register("tan")}
            error={errors.tan}
          />
        ) : (
          <div className="hidden sm:block" />
        )}
        <SelectField
          control={form.control}
          name="overtimePercent"
          label="Overtime"
          hint="The labour laws ask for double pay for many workers."
          options={[
            { value: "0", label: "Not paid, only shown" },
            { value: "100", label: "At the normal rate" },
            { value: "200", label: "At double the rate" },
          ]}
        />
      </div>
      <div>
        <h3 className="mb-3 font-medium">Professional tax of each branch</h3>
        <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          {openBranches.map((branch, index) => (
            <SelectField
              key={branch.id}
              control={form.control}
              name={`taxPlaces.${index}.place`}
              label={branch.name}
              options={[
                { value: NONE, label: "None" },
                ...places.map((name) => ({ value: name, label: name })),
              ]}
            />
          ))}
        </div>
      </div>
      <FieldError errors={[errors.root]} />
      <SubmitButton size="default" pending={isSubmitting} className="self-start">
        Save settings
      </SubmitButton>
    </form>
  )
}
