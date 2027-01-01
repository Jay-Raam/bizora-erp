"use client"

import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm, useWatch, type Path } from "react-hook-form"
import { toast } from "sonner"
import { SelectField } from "@/components/common/select-field"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { TDS_OPTIONS } from "@/features/trade/kinds"
import { useBranchNote } from "@/features/workspace/branch-note"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  PriceListsDocument,
  SaveContactDocument,
  type ContactQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { PARTY_STATES } from "@/shared/india"
import { parseRupees } from "@/shared/money"
import { contactSchema, type ContactValues } from "@/shared/trade/contact.schema"
import { PARTY, type Side } from "@/shared/trade/document-kinds"

const STATE_OPTIONS = PARTY_STATES.map((state) => ({
  value: state.code,
  label: state.name,
}))

/** Keeps what is typed as text, and hands on paise. Something that is no amount is refused. */
function LimitField({
  value,
  onChange,
  error,
}: {
  value: number | null | undefined
  onChange: (value: number | null) => void
  error?: string
}) {
  const [text, setText] = useState(value == null ? "" : (value / 100).toFixed(2))
  return (
    <Field data-invalid={!!error}>
      <FieldLabel htmlFor="creditLimit">Credit limit</FieldLabel>
      <Input
        id="creditLimit"
        className="h-9 bg-background"
        inputMode="decimal"
        placeholder="No limit"
        value={text}
        aria-invalid={!!error}
        onChange={(event) => {
          const typed = event.target.value
          setText(typed)
          onChange(typed.trim() === "" ? null : (parseRupees(typed) ?? Number.NaN))
        }}
      />
      <FieldDescription>In rupees. The most a customer may owe.</FieldDescription>
      <FieldError>{error}</FieldError>
    </Field>
  )
}

/** Nothing to choose, nothing to show: it stays away until there is a price list. */
function PriceListField({
  contact,
  value,
  onChange,
}: {
  contact: ContactQuery["contact"] | null
  value: string | null
  onChange: (value: string | null) => void
}) {
  const { settings } = useWorkspace()
  const { data } = useApi(PriceListsDocument, { at: settings.at })
  const lists = (data?.priceLists ?? []).map(({ id, name }) => ({ id, name }))
  // A closed one is not offered, but a customer who has it keeps it.
  if (contact?.priceListId && !lists.some((list) => list.id === contact.priceListId))
    lists.push({ id: contact.priceListId, name: contact.priceList ?? "" })
  if (lists.length === 0) return null
  return (
    <Field>
      <FieldLabel htmlFor="priceListId">Price list</FieldLabel>
      <Select
        value={value ?? "normal"}
        onValueChange={(picked) => onChange(picked === "normal" ? null : picked)}
      >
        <SelectTrigger id="priceListId" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="normal">Normal rates</SelectItem>
          {lists.map((list) => (
            <SelectItem key={list.id} value={list.id}>
              {list.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <FieldDescription>New invoices start with these rates.</FieldDescription>
    </Field>
  )
}

/** Adds a customer or vendor, or changes the one given. */
export function ContactSheet({
  side,
  contact,
  onClose,
}: {
  side: Side
  contact: ContactQuery["contact"] | null
  onClose: () => void
}) {
  const { at, basePath, branch, branches } = useWorkspace()
  const branchNote = useBranchNote()
  const { goTo, isLeaving } = useGoTo()
  const refresh = useRefresh()
  const words = PARTY[side]
  const form = useForm<ContactValues>({
    resolver: zodResolver(contactSchema),
    defaultValues: contact
      ? {
          name: contact.name,
          isCustomer: contact.isCustomer,
          isVendor: contact.isVendor,
          gstin: contact.gstin ?? "",
          stateCode: contact.stateCode,
          address: contact.address,
          email: contact.email,
          phone: contact.phone,
          termsDays: contact.termsDays,
          creditLimit: contact.creditLimit,
          pan: contact.gstin ? "" : (contact.pan ?? ""),
          tdsKind: contact.tdsKind,
          priceListId: contact.priceListId,
        }
      : {
          name: "",
          isCustomer: side === "sales",
          isVendor: side === "purchases",
          gstin: "",
          stateCode: (branch ?? branches[0])?.stateCode ?? "",
          address: "",
          email: "",
          phone: "",
          termsDays: 30,
          creditLimit: null,
          pan: "",
          tdsKind: null,
          priceListId: null,
        },
  })
  const { errors, isSubmitting } = form.formState
  const [isCustomer, isVendor, gstin] = useWatch({
    control: form.control,
    name: ["isCustomer", "isVendor", "gstin"],
  })

  const submit = form.handleSubmit(async (values) => {
    try {
      const { saveContact: id } = await callApi(SaveContactDocument, {
        at,
        id: contact?.id ?? null,
        values,
      })
      toast.success(contact ? "Changes saved" : `${words.one} added`)
      onClose()
      if (!contact) goTo(`${basePath}${words.path}/${id}`)
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })

  const text = (name: Path<ContactValues>) => ({
    registration: form.register(name),
    error: errors[name as keyof ContactValues],
  })

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full sm:max-w-lg">
        <SheetHeader>
          <SheetTitle className="text-lg">
            {contact ? `Edit ${contact.name}` : `Add ${words.one.toLowerCase()}`}
          </SheetTitle>
          <SheetDescription>
            {contact ? "Invoices already issued keep the details they had." : branchNote}
          </SheetDescription>
        </SheetHeader>
        <form
          id="contact"
          noValidate
          onSubmit={submit}
          className="grid flex-1 auto-rows-min gap-5 overflow-y-auto px-4 sm:grid-cols-2"
        >
          <TextField className="sm:col-span-2" label="Name" {...text("name")} />
          <TextField
            label="GSTIN"
            hint="Leave empty if not registered."
            registration={form.register("gstin", {
              // The first two digits are the state, so nobody has to choose it.
              onChange: (event) => {
                const code = String(event.target.value).slice(0, 2)
                if (PARTY_STATES.some((state) => state.code === code))
                  form.setValue("stateCode", code)
              },
            })}
            error={errors.gstin}
          />
          <SelectField
            control={form.control}
            name="stateCode"
            label="State"
            options={STATE_OPTIONS}
          />
          <TextField
            className="sm:col-span-2"
            label="Address"
            hint="Printed on invoices."
            {...text("address")}
          />
          <TextField label="Email" type="email" {...text("email")} />
          <TextField label="Phone" type="tel" {...text("phone")} />
          <TextField
            label="Days to pay"
            type="number"
            min={0}
            max={365}
            registration={form.register("termsDays", { valueAsNumber: true })}
            error={errors.termsDays}
          />
          <Controller
            control={form.control}
            name="creditLimit"
            render={({ field, fieldState }) => (
              <LimitField
                value={field.value}
                onChange={field.onChange}
                error={fieldState.error?.message}
              />
            )}
          />
          {isCustomer && (
            <Controller
              control={form.control}
              name="priceListId"
              render={({ field }) => (
                <PriceListField
                  contact={contact}
                  value={field.value ?? null}
                  onChange={field.onChange}
                />
              )}
            />
          )}
          {isVendor && (
            <>
              <Controller
                control={form.control}
                name="tdsKind"
                render={({ field }) => (
                  <Field>
                    <FieldLabel htmlFor="tdsKind">Hold back tax (TDS)</FieldLabel>
                    <Select
                      value={field.value ?? "none"}
                      onValueChange={(value) =>
                        field.onChange(value === "none" ? null : value)
                      }
                    >
                      <SelectTrigger id="tdsKind" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TDS_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FieldDescription>Each new bill starts with this.</FieldDescription>
                  </Field>
                )}
              />
              {gstin.trim() === "" && (
                <TextField
                  label="PAN"
                  className="[&_input]:uppercase"
                  hint="Kept encrypted. Without it, much more tax is held back."
                  {...text("pan")}
                />
              )}
            </>
          )}
          <fieldset className="flex flex-col gap-3 sm:col-span-2">
            {(["isCustomer", "isVendor"] as const).map((name) => (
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
                      {name === "isCustomer" ? "We sell to them" : "We buy from them"}
                    </FieldLabel>
                  </Field>
                )}
              />
            ))}
            <FieldError errors={[errors.isCustomer]} />
          </fieldset>
        </form>
        <SheetFooter>
          <FieldError errors={[errors.root]} />
          <SubmitButton form="contact" size="default" pending={isSubmitting || isLeaving}>
            {contact ? "Save changes" : `Add ${words.one.toLowerCase()}`}
          </SubmitButton>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
