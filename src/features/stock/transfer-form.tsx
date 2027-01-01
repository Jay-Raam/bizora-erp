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
import {
  SendTransferDocument,
  TransferBranchesDocument,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useApi } from "@/lib/use-api"
import { onlyByButton } from "@/lib/only-by-button"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { todayInIndia } from "@/shared/dates"
import {
  transferFormSchema,
  type TransferFormInput,
  type TransferValues,
} from "@/shared/trade/document.schema"
import { PickedBatch, useItemsWithBatches } from "./batch-fields"
import { ItemSelect, type ItemRow } from "./item-select"
import { ScanBox } from "./scan-box"
import { scanInto } from "./scan-into"

const EMPTY_LINE = { item: null, quantity: "", batch: "" }

export function TransferForm() {
  const { settings, basePath, branch, openBranches } = useWorkspace()
  const { at } = settings
  const { goTo, isLeaving } = useGoTo()
  const refresh = useRefresh()
  const senders = openBranches.filter((entry) => settings.can("transfer.add", entry.slug))
  const allowed = senders.length > 0
  const all = useApi(TransferBranchesDocument, { at }, { enabled: allowed })
  const form = useForm<TransferFormInput, unknown, TransferValues>({
    resolver: zodResolver(transferFormSchema),
    defaultValues: {
      fromBranchId: branch?.id ?? (senders.length === 1 ? senders[0].id : ""),
      toBranchId: "",
      date: todayInIndia(),
      notes: "",
      lines: [EMPTY_LINE],
    },
  })
  const { control } = form
  const { errors, isSubmitting } = form.formState
  const lines = useFieldArray({ control, name: "lines" })
  const [fromId, toId] = useWatch({ control, name: ["fromBranchId", "toBranchId"] })
  const watched = useWatch({ control, name: "lines" })
  const fromSlug = senders.find((entry) => entry.id === fromId)?.slug ?? null
  const withBatches = useItemsWithBatches(watched, fromSlug)
  if (!allowed) return <NoAccess what="transfers" />

  const addScanned = (item: ItemRow) => {
    const now = form.getValues("lines")
    const scanned = scanInto(now, item)
    if (scanned.line)
      if (scanned.index < now.length)
        lines.update(scanned.index, { ...now[scanned.index], ...scanned.line })
      else lines.append({ ...EMPTY_LINE, ...scanned.line }, { shouldFocus: false })
    return scanned.says
  }

  const branches = all.data?.transferBranches ?? []
  const from = branches.find((entry) => entry.id === fromId)
  const to = branches.find((entry) => entry.id === toId)
  const submit = form.handleSubmit(async (values) => {
    try {
      const { sendTransfer: id } = await callApi(SendTransferDocument, { at, values })
      toast.success("Goods sent")
      goTo(`${basePath}/stock/transfers/${id}`)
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
      className="flex max-w-3xl flex-col gap-6"
    >
      <PageHeader
        title="Send goods"
        description="They leave this branch now, and arrive when the other branch says so."
      >
        <Button type="button" variant="ghost" asChild>
          <Link href={`${basePath}/stock/transfers`}>Cancel</Link>
        </Button>
      </PageHeader>
      <div className="grid gap-5 sm:grid-cols-2">
        <SelectField
          control={control}
          name="fromBranchId"
          label="From"
          placeholder="Choose a branch"
          options={senders.map((entry) => ({ value: entry.id, label: entry.name }))}
        />
        <SelectField
          control={control}
          name="toBranchId"
          label="To"
          placeholder="Choose a branch"
          options={branches
            .filter((entry) => entry.open && entry.id !== fromId)
            .map((entry) => ({ value: entry.id, label: entry.name }))}
        />
        <TextField
          label="Date"
          type="date"
          registration={form.register("date")}
          error={errors.date}
        />
        <TextField
          label="Note"
          placeholder="Lorry number"
          registration={form.register("notes")}
          error={errors.notes}
        />
      </div>
      {from && to && (
        <p className="rounded-lg bg-muted px-4 py-3 text-sm" aria-live="polite">
          {from.gstin && from.gstin !== to.gstin
            ? "These branches have different GSTINs, so this is a tax invoice with GST on the cost of the goods."
            : "Both branches are under the same GSTIN, so a delivery challan is enough and there is no GST."}
        </p>
      )}
      <section>
        <h2 className="mb-3 text-lg font-semibold tracking-tight">Items</h2>
        <ScanBox branchSlug={fromSlug} onFound={addScanned} />
        <div className="flex flex-col divide-y border-y">
          {lines.fields.map((line, index) => {
            const problem = errors.lines?.[index]
            return (
              <div
                key={line.id}
                className="grid grid-cols-[minmax(0,1fr)_7rem_2rem] items-start gap-3 py-4"
              >
                <Controller
                  control={control}
                  name={`lines.${index}.item`}
                  render={({ field }) => (
                    <Field data-invalid={!!problem?.item}>
                      <FieldLabel htmlFor={`item-${index}`}>Item</FieldLabel>
                      <ItemSelect
                        id={`item-${index}`}
                        branchSlug={fromSlug}
                        onlyStock
                        value={field.value}
                        onChange={(item) => {
                          field.onChange(item && { id: item.id, name: item.name })
                          form.setValue(`lines.${index}.batch`, "")
                        }}
                        invalid={!!problem?.item}
                      />
                      <FieldError errors={[problem?.item as { message?: string }]} />
                    </Field>
                  )}
                />
                <TextField
                  label="Quantity"
                  inputMode="decimal"
                  autoComplete="off"
                  registration={form.register(`lines.${index}.quantity`)}
                  error={problem?.quantity}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="mt-6.5"
                  aria-label={`Remove line ${index + 1}`}
                  disabled={lines.fields.length === 1}
                  onClick={() => lines.remove(index)}
                >
                  <Trash2Icon />
                </Button>
                {withBatches.has(watched[index]?.item?.id ?? "") && (
                  <div className="col-span-2">
                    <PickedBatch
                      id={String(index)}
                      itemId={watched[index].item!.id}
                      branchSlug={fromSlug}
                      value={watched[index].batch}
                      onChange={(batch) => form.setValue(`lines.${index}.batch`, batch)}
                    />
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
        Send goods
      </SubmitButton>
    </form>
  )
}
