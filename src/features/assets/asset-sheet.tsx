"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"
import { SelectField } from "@/components/common/select-field"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { FieldError } from "@/components/ui/field"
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
  AccountChoicesDocument,
  SaveAssetDocument,
  type AssetQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import {
  assetFormSchema,
  type AssetFormInput,
  type AssetValues,
} from "@/shared/accounting/asset.schema"
import { METHOD_LABELS, METHODS } from "@/shared/accounting/depreciation"
import { todayInIndia } from "@/shared/dates"
import { toRupeesText } from "@/shared/money"

/** Adds an asset, or changes the one given. */
export function AssetSheet({
  asset,
  onClose,
}: {
  asset: AssetQuery["asset"] | null
  onClose: () => void
}) {
  const { settings, branch, openBranches, basePath } = useWorkspace()
  const { goTo, isLeaving } = useGoTo()
  const refresh = useRefresh()
  const { data } = useApi(AccountChoicesDocument, { at: settings.at, purpose: "assets" })
  const accounts = data?.accountChoices ?? []
  const branches = openBranches.filter((entry) => settings.can("asset.add", entry.slug))
  const form = useForm<AssetFormInput, unknown, AssetValues>({
    resolver: zodResolver(assetFormSchema),
    defaultValues: {
      name: asset?.name ?? "",
      number: asset?.number ?? "",
      note: asset?.note ?? "",
      branchId:
        asset?.branchId ?? branch?.id ?? (branches.length === 1 ? branches[0].id : ""),
      accountId: asset?.accountId ?? "",
      usedFrom: asset?.usedFrom ?? todayInIndia(),
      cost: toRupeesText(asset?.cost ?? 0),
      residual: toRupeesText(asset?.residual ?? 0),
      method: asset?.method ?? "straight",
      life: asset?.lifeMonths ? String(asset.lifeMonths / 12) : "",
      percent: asset?.rate ? String(asset.rate / 100) : "",
      opening: toRupeesText(asset?.opening ?? 0),
      openingOn: asset?.openingOn ?? "",
    },
  })
  const { errors, isSubmitting } = form.formState
  const method = useWatch({ control: form.control, name: "method" })
  const text = (name: keyof AssetFormInput) => ({
    registration: form.register(name),
    error: errors[name],
  })
  const amount = { inputMode: "decimal" as const, autoComplete: "off" }

  const submit = form.handleSubmit(async (values) => {
    try {
      const { saveAsset: id } = await callApi(SaveAssetDocument, {
        at: settings.at,
        id: asset?.id ?? null,
        values,
      })
      toast.success(asset ? "Changes saved" : "Asset added")
      onClose()
      if (!asset) goTo(`${basePath}/accounting/assets/${id}`)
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
            {asset ? `Edit ${asset.name}` : "Add asset"}
          </SheetTitle>
          <SheetDescription>
            This posts nothing. The purchase goes into the books with its bill.
          </SheetDescription>
        </SheetHeader>
        <form
          id="asset"
          noValidate
          onSubmit={submit}
          className="grid flex-1 auto-rows-min gap-5 overflow-y-auto px-4 sm:grid-cols-2"
        >
          <TextField className="sm:col-span-2" label="Name" {...text("name")} />
          <TextField
            label="Number"
            hint="Such as the serial number."
            autoComplete="off"
            {...text("number")}
          />
          <TextField label="In use since" type="date" {...text("usedFrom")} />
          {!branch && !asset && branches.length > 1 && (
            <SelectField
              className="sm:col-span-2"
              control={form.control}
              name="branchId"
              label="Branch"
              placeholder="Choose a branch"
              options={branches.map((entry) => ({ value: entry.id, label: entry.name }))}
            />
          )}
          <TextField
            label="Cost in rupees"
            hint="Without GST that you claim back."
            {...amount}
            {...text("cost")}
          />
          <SelectField
            control={form.control}
            name="accountId"
            label="Account"
            hint="The same as on its bill."
            options={accounts.map((account) => ({
              value: account.id,
              label: account.name,
            }))}
          />
          <SelectField
            className="sm:col-span-2"
            control={form.control}
            name="method"
            label="Loses value"
            options={METHODS.map((value) => ({ value, label: METHOD_LABELS[value] }))}
          />
          {method === "straight" ? (
            <TextField
              label="Life in years"
              hint="Usual: computers 3, office equipment 5, cars 8, furniture 10, machines 15."
              inputMode="numeric"
              autoComplete="off"
              {...text("life")}
            />
          ) : (
            <TextField
              label="Percent a year"
              hint="Usual: computers 63.16, office equipment 45.07, cars 31.23, furniture 25.89, machines 18.1."
              {...amount}
              {...text("percent")}
            />
          )}
          <TextField
            label="Worth at the end"
            hint="Often 5% of the cost. Empty for nothing."
            {...amount}
            {...text("residual")}
          />
          <fieldset className="grid gap-5 sm:col-span-2 sm:grid-cols-2">
            <legend className="mb-3 text-sm text-muted-foreground">
              Only for something you had before Bizora:
            </legend>
            <TextField label="Written off so far" {...amount} {...text("opening")} />
            <TextField
              label="Until"
              type="date"
              hint="Mostly the last 31 March."
              {...text("openingOn")}
            />
          </fieldset>
          <TextField className="sm:col-span-2" label="Note" {...text("note")} />
        </form>
        <SheetFooter>
          <FieldError errors={[errors.root]} />
          <SubmitButton form="asset" size="default" pending={isSubmitting || isLeaving}>
            {asset ? "Save changes" : "Add asset"}
          </SubmitButton>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
