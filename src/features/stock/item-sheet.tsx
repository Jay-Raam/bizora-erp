"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { SelectField } from "@/components/common/select-field"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldContent, FieldError, FieldLabel } from "@/components/ui/field"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { useBranchNote } from "@/features/workspace/branch-note"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SaveItemDocument, type ItemQuery } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { startOfFinancialYear, todayInIndia } from "@/shared/dates"
import { formatRate, gstRatesOn } from "@/shared/gst"
import { formatQuantity, toRupeesText } from "@/shared/money"
import { ownBarcode } from "@/shared/trade/barcode"
import { UNITS } from "@/shared/trade/document-kinds"
import {
  itemFormSchema,
  type ItemFormInput,
  type ItemValues,
} from "@/shared/trade/item.schema"

type StockItem = ItemQuery["item"]

/** Adds an item, or changes the one given. */
export function ItemSheet({
  item,
  onClose,
}: {
  item: StockItem | null
  onClose: () => void
}) {
  const { basePath, at: here } = useWorkspace()
  const branchNote = useBranchNote()
  const { goTo, isLeaving } = useGoTo()
  const refresh = useRefresh()
  const today = todayInIndia()
  const form = useForm<ItemFormInput, unknown, ItemValues>({
    resolver: zodResolver(itemFormSchema),
    defaultValues: {
      code: item?.code ?? "",
      name: item?.name ?? "",
      kind: item?.kind ?? "goods",
      unit: (item?.unit ?? "pcs") as ItemFormInput["unit"],
      packUnit: (item?.packUnit ?? "") as ItemFormInput["packUnit"],
      packSize: item?.packSize ? formatQuantity(item.packSize) : "",
      hsn: item?.hsn ?? "",
      barcode: item?.barcode ?? "",
      saleRate: toRupeesText(item?.saleRate ?? 0),
      purchaseRate: toRupeesText(item?.purchaseRate ?? 0),
      tracksStock: item?.tracksStock ?? true,
      tracksBatches: item?.tracksBatches ?? false,
      reorderLevel: item?.reorderLevel ? formatQuantity(item.reorderLevel) : "",
      gstRate: String(item?.gstRates[0]?.rate ?? 500),
      gstFrom: item?.gstRates[0]?.startsOn ?? startOfFinancialYear(today),
    },
  })
  const { errors, isSubmitting } = form.formState
  const [kind, tracksStock, gstFrom, unit, packUnit] = useWatch({
    control: form.control,
    name: ["kind", "tracksStock", "gstFrom", "unit", "packUnit"],
  })

  const submit = form.handleSubmit(async (values) => {
    try {
      const { saveItem: id } = await callApi(SaveItemDocument, {
        at: here,
        id: item?.id ?? null,
        values,
      })
      toast.success(item ? "Changes saved" : "Item added")
      onClose()
      if (!item) goTo(`${basePath}/stock/items/${id}`)
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="text-lg">
            {item ? `Edit ${item.name}` : "Add item"}
          </SheetTitle>
          <SheetDescription>
            {item
              ? "The code, the kind and stock counting stay as they are."
              : `${branchNote} Stock starts at zero.`}
          </SheetDescription>
        </SheetHeader>
        <form
          id="item"
          noValidate
          onSubmit={submit}
          className="grid flex-1 auto-rows-min gap-5 overflow-y-auto px-4 sm:grid-cols-2"
        >
          <TextField
            className="sm:col-span-2"
            label="Name"
            placeholder="Cotton saree, checked"
            registration={form.register("name")}
            error={errors.name}
          />
          <TextField
            label="Code"
            readOnly={item !== null}
            registration={form.register("code")}
            error={errors.code}
          />
          {!item && (
            <SelectField
              control={form.control}
              name="kind"
              label="Kind"
              options={[
                { value: "goods", label: "Goods" },
                { value: "service", label: "Service" },
              ]}
              onPick={(next) => {
                form.setValue("tracksStock", next === "goods")
                if (next !== "goods") {
                  form.setValue("tracksBatches", false)
                  form.setValue("packUnit", "")
                  form.setValue("packSize", "")
                }
              }}
            />
          )}
          <SelectField
            control={form.control}
            name="unit"
            label="Unit"
            options={UNITS.map((unit) => ({ value: unit, label: unit }))}
          />
          <TextField
            label={kind === "service" ? "SAC" : "HSN"}
            hint="4, 6 or 8 digits."
            inputMode="numeric"
            registration={form.register("hsn")}
            error={errors.hsn}
          />
          {kind === "goods" && (
            <SelectField
              control={form.control}
              name="packUnit"
              label="Also comes in"
              hint="To buy or sell boxes and count pieces."
              emptyValue="none"
              options={[
                { value: "none", label: "No bigger unit" },
                ...UNITS.filter((one) => one !== unit).map((one) => ({
                  value: one,
                  label: one,
                })),
              ]}
              onPick={(next) => next === "" && form.setValue("packSize", "")}
            />
          )}
          {kind === "goods" && packUnit !== "" && (
            <TextField
              label={`How many ${unit} in one ${packUnit}`}
              hint="Papers you wrote before keep their number."
              inputMode="decimal"
              autoComplete="off"
              placeholder="12"
              registration={form.register("packSize")}
              error={errors.packSize}
            />
          )}
          {kind === "goods" && (
            <TextField
              className="sm:col-span-2"
              label="Barcode"
              hint="Click here and scan the goods. Or make one, and print labels for it."
              autoComplete="off"
              registration={form.register("barcode")}
              error={errors.barcode}
              // A scanner ends with Enter, which must not save the half-filled form.
              onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
              action={
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto p-0"
                  onClick={() =>
                    form.setValue("barcode", ownBarcode(), { shouldDirty: true })
                  }
                >
                  Make one
                </Button>
              }
            />
          )}
          <TextField
            label="Selling rate (₹)"
            inputMode="decimal"
            registration={form.register("saleRate")}
            error={errors.saleRate}
          />
          <TextField
            label="Buying rate (₹)"
            inputMode="decimal"
            registration={form.register("purchaseRate")}
            error={errors.purchaseRate}
          />
          <SelectField
            control={form.control}
            name="gstRate"
            label="GST"
            options={gstRatesOn(gstFrom || today).map((rate) => ({
              value: String(rate),
              label: formatRate(rate),
            }))}
          />
          <TextField
            label="GST rate starts on"
            type="date"
            hint={
              item ? "A new date adds a rate. Older documents keep theirs." : undefined
            }
            registration={form.register("gstFrom")}
            error={errors.gstFrom}
          />
          {!item && kind === "goods" && (
            <Controller
              control={form.control}
              name="tracksStock"
              render={({ field }) => (
                <Field orientation="horizontal" className="sm:col-span-2">
                  <Checkbox
                    id="tracksStock"
                    checked={field.value}
                    onCheckedChange={(checked) => {
                      field.onChange(checked === true)
                      if (checked !== true) form.setValue("tracksBatches", false)
                    }}
                  />
                  <FieldLabel htmlFor="tracksStock" className="font-normal">
                    Count the stock of this item
                  </FieldLabel>
                </Field>
              )}
            />
          )}
          {tracksStock && (
            <Controller
              control={form.control}
              name="tracksBatches"
              render={({ field }) => (
                <Field orientation="horizontal" className="sm:col-span-2">
                  <Checkbox
                    id="tracksBatches"
                    checked={field.value ?? false}
                    onCheckedChange={(checked) => field.onChange(checked === true)}
                  />
                  <FieldContent>
                    <FieldLabel htmlFor="tracksBatches" className="font-normal">
                      It has batches, with or without an expiry date
                    </FieldLabel>
                    <FieldError errors={[errors.tracksBatches]} />
                  </FieldContent>
                </Field>
              )}
            />
          )}
          {tracksStock && (
            <TextField
              className="sm:col-span-2"
              label="Order again at"
              hint="The list warns you when stock falls to this."
              inputMode="decimal"
              registration={form.register("reorderLevel")}
              error={errors.reorderLevel}
            />
          )}
        </form>
        <SheetFooter>
          <FieldError errors={[errors.root]} />
          <SubmitButton form="item" size="default" pending={isSubmitting || isLeaving}>
            {item ? "Save changes" : "Add item"}
          </SubmitButton>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
