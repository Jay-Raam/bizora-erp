"use client"

import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { PlusIcon, Trash2Icon } from "lucide-react"
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SelectField } from "@/components/common/select-field"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { AccountChoicesDocument, AdjustStockDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useApi } from "@/lib/use-api"
import { onlyByButton } from "@/lib/only-by-button"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { todayInIndia } from "@/shared/dates"
import { toRupeesText } from "@/shared/money"
import {
  adjustmentFormSchema,
  type AdjustmentFormInput,
  type AdjustmentValues,
} from "@/shared/trade/document.schema"
import { PickedBatch, TypedBatch, useItemsWithBatches } from "./batch-fields"
import { ItemSelect, type ItemRow } from "./item-select"
import { ScanBox } from "./scan-box"
import { scanInto } from "./scan-into"

const EMPTY_LINE = {
  item: null,
  direction: "take" as const,
  quantity: "",
  unitCost: "",
  batch: "",
  expiresOn: "",
}

export function AdjustmentForm() {
  const { settings, basePath, branch, openBranches } = useWorkspace()
  const { at } = settings
  const { goTo, isLeaving } = useGoTo()
  const refresh = useRefresh()
  const branches = openBranches.filter((entry) =>
    settings.can("adjustment.add", entry.slug)
  )
  const allowed = branches.length > 0
  const accounts = useApi(
    AccountChoicesDocument,
    { at, purpose: "stock" },
    { enabled: allowed }
  )
  const form = useForm<AdjustmentFormInput, unknown, AdjustmentValues>({
    resolver: zodResolver(adjustmentFormSchema),
    defaultValues: {
      branchId: branch?.id ?? (branches.length === 1 ? branches[0].id : ""),
      date: todayInIndia(),
      reason: "",
      accountId: "",
      lines: [EMPTY_LINE],
    },
  })
  const { control } = form
  const { errors, isSubmitting } = form.formState
  const lines = useFieldArray({ control, name: "lines" })
  const [watched, branchId] = useWatch({ control, name: ["lines", "branchId"] })
  const slug = branches.find((entry) => entry.id === branchId)?.slug ?? null
  const withBatches = useItemsWithBatches(watched, slug)
  if (!allowed) return <NoAccess what="stock corrections" />

  const addScanned = (item: ItemRow) => {
    const now = form.getValues("lines")
    const scanned = scanInto(now, item)
    if (scanned.line) {
      const line = { ...(now[scanned.index] ?? EMPTY_LINE), ...scanned.line }
      const unitCost = line.unitCost || toRupeesText(item.purchaseRate ?? 0)
      if (scanned.index < now.length) lines.update(scanned.index, { ...line, unitCost })
      else lines.append({ ...line, unitCost }, { shouldFocus: false })
    }
    return scanned.says
  }

  const submit = form.handleSubmit(async (values) => {
    try {
      const { adjustStock: adjustment } = await callApi(AdjustStockDocument, {
        at,
        values,
      })
      toast.success(
        adjustment.status === "approval"
          ? "Correction sent for approval"
          : "Stock corrected"
      )
      goTo(`${basePath}/stock/adjustments?open=${adjustment.id}`)
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <form
      onKeyDown={onlyByButton}
      noValidate
      onSubmit={submit}
      className="flex max-w-4xl flex-col gap-6"
    >
      <PageHeader
        title="Correct stock"
        description="The books follow: the value goes to or from the account you choose."
      >
        <Button type="button" variant="ghost" asChild>
          <Link href={`${basePath}/stock/adjustments`}>Cancel</Link>
        </Button>
      </PageHeader>
      <div className="grid gap-5 sm:grid-cols-2">
        <SelectField
          control={control}
          name="branchId"
          label="Branch"
          placeholder="Choose a branch"
          options={branches.map((entry) => ({ value: entry.id, label: entry.name }))}
        />
        <TextField
          label="Date"
          type="date"
          registration={form.register("date")}
          error={errors.date}
        />
        <TextField
          label="Reason"
          placeholder="Yearly count"
          registration={form.register("reason")}
          error={errors.reason}
        />
        <SelectField
          control={control}
          name="accountId"
          label="Account"
          hint="Stock differences for a count. Owner's capital for opening stock."
          options={(accounts.data?.accountChoices ?? []).map((account) => ({
            value: account.id,
            label: account.name,
          }))}
        />
      </div>
      <section>
        <h2 className="mb-3 text-lg font-semibold tracking-tight">Items</h2>
        <ScanBox branchSlug={slug} onFound={addScanned} />
        <div className="flex flex-col divide-y border-y">
          {lines.fields.map((line, index) => {
            const problem = errors.lines?.[index]
            return (
              <div
                key={line.id}
                className="grid grid-cols-[1fr_1fr_2rem] items-start gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_9rem_7rem_8rem_2rem]"
              >
                <Controller
                  control={control}
                  name={`lines.${index}.item`}
                  render={({ field }) => (
                    <Field
                      data-invalid={!!problem?.item}
                      className="col-span-3 sm:col-span-1"
                    >
                      <FieldLabel htmlFor={`item-${index}`}>Item</FieldLabel>
                      <ItemSelect
                        id={`item-${index}`}
                        branchSlug={slug}
                        onlyStock
                        value={field.value}
                        onChange={(item) => {
                          field.onChange(item && { id: item.id, name: item.name })
                          form.setValue(`lines.${index}.batch`, "")
                          form.setValue(`lines.${index}.expiresOn`, "")
                          if (item?.purchaseRate)
                            form.setValue(
                              `lines.${index}.unitCost`,
                              toRupeesText(item.purchaseRate)
                            )
                        }}
                        invalid={!!problem?.item}
                      />
                      <FieldError errors={[problem?.item as { message?: string }]} />
                    </Field>
                  )}
                />
                <SelectField
                  control={control}
                  name={`lines.${index}.direction`}
                  label="Change"
                  options={[
                    { value: "take", label: "Take away" },
                    { value: "add", label: "Add" },
                  ]}
                />
                <TextField
                  label="Quantity"
                  inputMode="decimal"
                  autoComplete="off"
                  registration={form.register(`lines.${index}.quantity`)}
                  error={problem?.quantity}
                />
                {watched[index]?.direction === "add" ? (
                  <TextField
                    label="Cost of one (₹)"
                    inputMode="decimal"
                    autoComplete="off"
                    registration={form.register(`lines.${index}.unitCost`)}
                    error={problem?.unitCost}
                  />
                ) : (
                  <span className="hidden sm:block" />
                )}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="sm:mt-6.5"
                  aria-label={`Remove line ${index + 1}`}
                  disabled={lines.fields.length === 1}
                  onClick={() => lines.remove(index)}
                >
                  <Trash2Icon />
                </Button>
                {withBatches.has(watched[index]?.item?.id ?? "") && (
                  <div className="col-span-3 sm:col-span-4">
                    {watched[index].direction === "add" ? (
                      <TypedBatch
                        id={String(index)}
                        batch={watched[index].batch}
                        expiresOn={watched[index].expiresOn}
                        onBatch={(batch) => form.setValue(`lines.${index}.batch`, batch)}
                        onExpiresOn={(day) =>
                          form.setValue(`lines.${index}.expiresOn`, day)
                        }
                        problem={problem}
                      />
                    ) : (
                      <PickedBatch
                        id={String(index)}
                        itemId={watched[index].item!.id}
                        branchSlug={slug}
                        value={watched[index].batch}
                        onChange={(batch) => form.setValue(`lines.${index}.batch`, batch)}
                      />
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <FieldError
          className="mt-2"
          errors={[errors.lines?.root, errors.lines as { message?: string }]}
        />
        <Button
          type="button"
          variant="outline"
          className="mt-3"
          onClick={() => lines.append(EMPTY_LINE)}
        >
          <PlusIcon /> Add item
        </Button>
      </section>
      <FieldError errors={[errors.root]} />
      <SubmitButton pending={isSubmitting || isLeaving} className="self-start">
        Correct stock
      </SubmitButton>
    </form>
  )
}
