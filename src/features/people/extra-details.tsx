"use client"

import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { PencilIcon } from "lucide-react"
import { FormProvider, useForm, useFormContext } from "react-hook-form"
import { toast } from "sonner"
import { z } from "zod"
import { ContextField } from "@/components/common/context-field"
import { Facts } from "@/components/common/facts"
import { SelectField } from "@/components/common/select-field"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { FieldError, FieldLegend, FieldSet } from "@/components/ui/field"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  SaveEmployeeExtraDocument,
  type EmployeeQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { formatDate, type IsoDate } from "@/shared/dates"
import {
  extraField,
  groupsWith,
  valueSchema,
  type ExtraField,
  type FieldValue,
} from "@/shared/people/extra-fields"

type Employee = EmployeeQuery["employee"]
const NONE = "none"

/** The optional details this company asks for. Nothing when it asks for none. */
export function ExtraDetails({
  employee,
  values,
  editable,
}: {
  employee: Employee
  values: FieldValue[]
  editable: boolean
}) {
  const [isOpen, setOpen] = useState(false)
  if (values.length === 0) return null
  const filled = values.flatMap(({ key, value }) => {
    const field = extraField(key)
    if (!field || value === "") return []
    const shown = field.kind === "date" ? formatDate(value as IsoDate) : value
    return [{ label: field.label, value: shown }]
  })
  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold tracking-tight">More details</h2>
        {editable && (
          <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
            <PencilIcon /> Fill in
          </Button>
        )}
      </div>
      {filled.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing filled in yet.</p>
      ) : (
        <Facts facts={filled} />
      )}
      {isOpen && (
        <ExtraSheet employee={employee} values={values} onClose={() => setOpen(false)} />
      )}
    </section>
  )
}

function ExtraSheet({
  employee,
  values,
  onClose,
}: {
  employee: Employee
  values: FieldValue[]
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const keys = values.map((entry) => entry.key)
  const form = useForm<Record<string, string>>({
    resolver: zodResolver(
      z.object(
        Object.fromEntries(keys.map((key) => [key, valueSchema(extraField(key)!)]))
      )
    ),
    defaultValues: Object.fromEntries(values.map(({ key, value }) => [key, value])),
  })
  const submit = form.handleSubmit(async (typed) => {
    try {
      await callApi(SaveEmployeeExtraDocument, {
        at,
        id: employee.id,
        values: keys.map((key) => ({ key, value: typed[key] })),
      })
      toast.success("Changes saved")
      onClose()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="text-lg">More about {employee.name}</SheetTitle>
          <SheetDescription>Seen only by HR and by them.</SheetDescription>
        </SheetHeader>
        <FormProvider {...form}>
          <form
            id="extra"
            noValidate
            onSubmit={submit}
            className="flex flex-1 flex-col gap-8 overflow-y-auto px-4 pb-4"
          >
            {groupsWith(keys).map((group) => (
              <FieldSet key={group.title}>
                <FieldLegend>{group.title}</FieldLegend>
                <div className="grid gap-5 sm:grid-cols-2">
                  {group.fields.map((field) => (
                    <ExtraInput key={field.key} field={field} />
                  ))}
                </div>
              </FieldSet>
            ))}
          </form>
        </FormProvider>
        <SheetFooter>
          <FieldError errors={[form.formState.errors.root]} />
          <SubmitButton form="extra" size="default" pending={form.formState.isSubmitting}>
            Save changes
          </SubmitButton>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

function ExtraInput({ field }: { field: ExtraField }) {
  const { control } = useFormContext<Record<string, string>>()
  if (field.kind === "choice")
    return (
      <SelectField
        control={control}
        name={field.key}
        label={field.label}
        emptyValue={NONE}
        options={[
          { value: NONE, label: "Not chosen" },
          ...field.choices!.map((choice) => ({ value: choice, label: choice })),
        ]}
      />
    )
  const types = { date: "date", email: "email", phone: "tel" } as const
  return (
    <div className={field.kind === "long" ? "sm:col-span-2" : undefined}>
      <ContextField
        name={field.key}
        label={field.label}
        long={field.kind === "long"}
        type={types[field.kind as keyof typeof types]}
        inputMode={field.kind === "number" ? "numeric" : undefined}
      />
    </div>
  )
}
