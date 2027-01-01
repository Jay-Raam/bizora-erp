"use client"

import { useRef } from "react"
import { Controller, useFormContext, useFormState, useWatch } from "react-hook-form"
import { SelectField } from "@/components/common/select-field"
import { TextField } from "@/components/common/text-field"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { ContactSelect } from "@/features/contacts/contact-select"
import { useWorkspace } from "@/features/workspace/workspace-context"
import type { WorkspaceBranch } from "@/features/workspace/workspace-data"
import { ContactDocument, PlacesDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { addDays } from "@/shared/dates"
import { PARTY_STATES } from "@/shared/india"
import { DOCUMENT_KINDS, PARTY, type DocumentKind } from "@/shared/trade/document-kinds"
import type { DocumentFormInput, PickedRecord } from "@/shared/trade/document.schema"
import { Locked, type EditLevel } from "./locked"
import { TDS_OPTIONS } from "./kinds"
import { useCustomerRates } from "./use-customer-rates"

const STATE_OPTIONS = PARTY_STATES.map((state) => ({
  value: state.code,
  label: state.name,
}))

/** Where the goods of an order go. Asked only when there are units besides the branch. */
function ShipToField() {
  const { settings } = useWorkspace()
  const { control } = useFormContext<DocumentFormInput>()
  const branchId = useWatch({ control, name: "branchId" })
  const { data } = useApi(PlacesDocument, {
    at: settings.at,
    kind: "unit",
    onlyOpen: true,
  })
  const units = (data?.places ?? []).filter((unit) => unit.branchId === branchId)
  if (units.length === 0) return null
  return (
    <SelectField
      control={control}
      name="shipToId"
      label="Ship to"
      className="sm:col-span-2"
      emptyValue="branch"
      options={[
        { value: "branch", label: "The branch itself" },
        ...units.map((unit) => ({ value: unit.id, label: unit.name })),
      ]}
    />
  )
}

/** Who, where and when. */
export function DocumentFields({
  kind,
  branches,
  level,
}: {
  kind: DocumentKind
  branches: WorkspaceBranch[]
  /** Set when an issued order or bill is being changed. */
  level?: EditLevel
}) {
  const { settings, branch } = useWorkspace()
  const { control, register, setValue, getValues } = useFormContext<DocumentFormInput>()
  const { errors } = useFormState({ control })
  const branchId = useWatch({ control, name: "branchId" })
  const { side, posts, label } = DOCUMENT_KINDS[kind]
  const isSale = side === "sales"
  const { followCustomer } = useCustomerRates()
  // Whose rates the lines have now.
  const ratesOf = useRef(getValues("contact")?.id ?? null)
  const contactId = useWatch({ control, name: "contact" })?.id
  const customer = useApi(
    ContactDocument,
    { at: settings.at, id: contactId ?? "" },
    { enabled: isSale && contactId !== undefined }
  )
  const priceList = customer.data?.contact.priceList
  const changing = level !== undefined
  // Only an order that nothing was made from can change who it is dated and sent to.
  const fixed = changing && !(kind === "purchaseOrder" && level === "all")

  /** A known customer brings their state and their days to pay. */
  async function takeTermsOf(contact: PickedRecord) {
    const { contact: details } = await callApi(ContactDocument, {
      at: settings.at,
      id: contact.id,
    })
    // Someone else may have been picked while this was loading.
    if (getValues("contact")?.id !== contact.id) return
    setValue("dueDate", addDays(getValues("date"), details.termsDays))
    setValue("placeOfSupply", details.stateCode)
    setValue("tdsKind", details.tdsKind ?? "")
  }

  return (
    <section className="grid gap-5 sm:grid-cols-2">
      <Locked when={changing}>
        <Controller
          control={control}
          name="contact"
          render={({ field }) => (
            <Field data-invalid={!!errors.contact} className="sm:col-span-2">
              <FieldLabel htmlFor="contact">{PARTY[side].one}</FieldLabel>
              <ContactSelect
                id="contact"
                side={side}
                branchSlug={branches.find((entry) => entry.id === branchId)?.slug ?? null}
                value={field.value}
                onChange={(contact) => {
                  field.onChange(contact)
                  // The form still works without these, so a failed load is not a problem to show.
                  if (contact) takeTermsOf(contact).catch(() => undefined)
                  if (isSale)
                    void followCustomer(ratesOf.current, contact?.id ?? null).then(
                      (done) => {
                        if (done) ratesOf.current = contact?.id ?? null
                      }
                    )
                }}
                invalid={!!errors.contact}
              />
              <FieldError errors={[errors.contact]} />
              {priceList && <FieldDescription>Price list: {priceList}</FieldDescription>}
            </Field>
          )}
        />
      </Locked>
      {(!branch || branches.length !== 1) && (
        <Locked when={changing}>
          <SelectField
            control={control}
            name="branchId"
            label="Branch"
            placeholder="Choose a branch"
            className="sm:col-span-2"
            options={branches.map((entry) => ({ value: entry.id, label: entry.name }))}
          />
        </Locked>
      )}
      <Locked when={fixed}>
        <TextField
          label={`${label} date`}
          type="date"
          registration={register("date")}
          error={errors.date}
        />
      </Locked>
      <TextField
        label={
          posts
            ? "To be paid by"
            : kind === "deliveryChallan"
              ? "Invoice by"
              : isSale
                ? "Good until"
                : "Wanted by"
        }
        type="date"
        registration={register("dueDate")}
        error={errors.dueDate}
      />
      {kind === "purchaseOrder" && (
        <Locked when={fixed}>
          <ShipToField />
        </Locked>
      )}
      {isSale ? (
        <SelectField
          control={control}
          name="placeOfSupply"
          label="Place of supply"
          hint="Where the goods go. It decides between CGST with SGST, and IGST."
          options={STATE_OPTIONS}
        />
      ) : (
        <Locked when={level === "notes"}>
          <TextField
            label={posts ? "Vendor's bill number" : "Vendor's reference"}
            registration={register("reference")}
            error={errors.reference}
          />
        </Locked>
      )}
      {kind === "bill" && (
        <Locked when={level === "paper" || level === "notes"}>
          <SelectField
            control={control}
            name="tdsKind"
            label="Hold back tax (TDS)"
            hint="Worked out when it is saved, with the other bills of this vendor."
            emptyValue="none"
            options={TDS_OPTIONS}
          />
        </Locked>
      )}
      {isSale ? (
        <TextField
          label="Customer's order number"
          registration={register("reference")}
          error={errors.reference}
        />
      ) : (
        <Locked when={fixed}>
          <Controller
            control={control}
            name="reverseCharge"
            render={({ field }) => (
              <Field orientation="horizontal" className="items-start sm:pt-7">
                <Checkbox
                  id="reverseCharge"
                  checked={field.value}
                  onCheckedChange={(checked) => field.onChange(checked === true)}
                />
                <div>
                  <FieldLabel htmlFor="reverseCharge">Reverse charge</FieldLabel>
                  <FieldDescription>
                    We pay the GST to the government, not to the vendor.
                  </FieldDescription>
                </div>
              </Field>
            )}
          />
        </Locked>
      )}
    </section>
  )
}
