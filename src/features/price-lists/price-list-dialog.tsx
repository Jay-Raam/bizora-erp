"use client"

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
import { FieldError } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { SavePriceListDocument, type PriceListQuery } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import {
  priceListFormSchema,
  type PriceListFormInput,
  type PriceListValues,
} from "@/shared/trade/price-list.schema"

const WAYS = [
  { value: "below", label: "Below the normal rate" },
  { value: "above", label: "Above the normal rate" },
  { value: "same", label: "The normal rate" },
]

/** Adds a price list, or changes the one given. */
export function PriceListDialog({
  list,
  onClose,
}: {
  list: PriceListQuery["priceList"] | null
  onClose: () => void
}) {
  const { settings, basePath } = useWorkspace()
  const { goTo, isLeaving } = useGoTo()
  const refresh = useRefresh()
  const form = useForm<PriceListFormInput, unknown, PriceListValues>({
    resolver: zodResolver(priceListFormSchema),
    defaultValues: {
      name: list?.name ?? "",
      way: !list || list.change < 0 ? "below" : list.change > 0 ? "above" : "same",
      percent: list?.change ? String(Math.abs(list.change) / 100) : "",
    },
  })
  const { errors, isSubmitting } = form.formState
  const way = useWatch({ control: form.control, name: "way" })

  const submit = form.handleSubmit(async (values) => {
    try {
      const { savePriceList: id } = await callApi(SavePriceListDocument, {
        at: settings.at,
        id: list?.id ?? null,
        values,
      })
      toast.success(list ? "Changes saved" : "Price list added")
      onClose()
      if (!list) goTo(`${basePath}/stock/price-lists/${id}`)
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{list ? `Edit ${list.name}` : "New price list"}</DialogTitle>
          <DialogDescription>
            This counts for all items. One item can get a rate of its own afterwards.
          </DialogDescription>
        </DialogHeader>
        <form noValidate onSubmit={submit} className="grid gap-5 sm:grid-cols-2">
          <TextField
            className="sm:col-span-2"
            label="Name"
            placeholder="Wholesale"
            autoComplete="off"
            registration={form.register("name")}
            error={errors.name}
          />
          <SelectField control={form.control} name="way" label="Rates" options={WAYS} />
          {way !== "same" && (
            <TextField
              label="Percent"
              inputMode="decimal"
              autoComplete="off"
              placeholder="10"
              registration={form.register("percent")}
              error={errors.percent}
            />
          )}
          <FieldError className="sm:col-span-2" errors={[errors.root]} />
          <DialogFooter className="sm:col-span-2">
            <SubmitButton size="default" pending={isSubmitting || isLeaving}>
              {list ? "Save changes" : "Add price list"}
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
