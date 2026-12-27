"use client"

import { PlusIcon, XIcon } from "lucide-react"
import { get, useFieldArray, useFormContext, useFormState } from "react-hook-form"
import { ContextField } from "@/components/common/context-field"
import { SelectField } from "@/components/common/select-field"
import { Button } from "@/components/ui/button"
import { FieldError, FieldLegend, FieldSet } from "@/components/ui/field"
import {
  ORGANISATION_TYPES,
  type ProfileFormInput,
} from "@/shared/organisation/profile.schema"
import { AddressFields } from "./address-fields"

const NONE = "none"

/** The details of a company, in a form that holds them under "profile". None of them is needed. */
export function ProfileFields({ locked = false }: { locked?: boolean }) {
  const { control } = useFormContext<{ profile: ProfileFormInput }>()
  return (
    <>
      <FieldSet>
        <FieldLegend>Details</FieldLegend>
        <div className="grid gap-5 sm:grid-cols-2">
          <ContextField
            name="profile.legalName"
            label="Legal name"
            readOnly={locked}
            hint="As it is registered."
          />
          <ContextField name="profile.code" label="Short code" />
          <SelectField
            control={control}
            name="profile.type"
            label="Type"
            emptyValue={NONE}
            options={[
              { value: NONE, label: "Not chosen" },
              ...ORGANISATION_TYPES.map((type) => ({ value: type, label: type })),
            ]}
          />
          <ContextField name="profile.industry" label="Industry" />
          <ContextField name="profile.establishedOn" label="Founded on" type="date" />
          <ContextField
            name="profile.website"
            label="Website"
            type="url"
            placeholder="https://"
          />
          <ContextField name="profile.email" label="Company email" type="email" />
          <ContextField name="profile.mobile" label="Mobile" type="tel" />
          <ContextField name="profile.landline" label="Landline" type="tel" />
        </div>
      </FieldSet>
      <FieldSet>
        <FieldLegend>Registered address</FieldLegend>
        <AddressFields prefix="profile.address" readOnly={locked} />
      </FieldSet>
      <People
        name="contacts"
        title="Contact people"
        add="Add contact"
        empty={{ name: "", designation: "", mobile: "", email: "" }}
        fields={[
          { key: "name", label: "Name" },
          { key: "designation", label: "Job title" },
          { key: "mobile", label: "Mobile", type: "tel" },
          { key: "email", label: "Email", type: "email" },
        ]}
      />
      <FieldSet>
        <FieldLegend>Tax and registrations</FieldLegend>
        <p className="text-sm text-muted-foreground">
          The GSTIN belongs to each branch, because every state has its own.
        </p>
        <div className="grid gap-5 sm:grid-cols-2">
          <ContextField
            name="profile.pan"
            label="PAN"
            readOnly={locked}
            className="[&_input]:uppercase"
          />
          <ContextField name="profile.tan" label="TAN" className="[&_input]:uppercase" />
          <ContextField
            name="profile.msme"
            label="MSME registration"
            placeholder="UDYAM-TN-00-1234567"
          />
          <ContextField name="profile.pf" label="PF registration" />
          <ContextField name="profile.esi" label="ESI registration" />
        </div>
      </FieldSet>
      <People
        name="directors"
        title="Directors and partners"
        add="Add director"
        empty={{ name: "", position: "", share: "" }}
        fields={[
          { key: "name", label: "Name" },
          { key: "position", label: "Position" },
          { key: "share", label: "Share in %", inputMode: "decimal" },
        ]}
      />
      <ContextField name="profile.notes" label="Notes" long />
    </>
  )
}

type Column = {
  key: string
  label: string
  type?: string
  inputMode?: "decimal"
}

function People({
  name,
  title,
  add,
  empty,
  fields,
}: {
  name: "contacts" | "directors"
  title: string
  add: string
  empty: object
  fields: Column[]
}) {
  const { control } = useFormContext<{ profile: ProfileFormInput }>()
  const { errors } = useFormState({ control })
  const rows = useFieldArray({ control, name: `profile.${name}` })
  const problem = get(errors, `profile.${name}`) as
    { message?: string; root?: { message?: string } } | undefined
  return (
    <FieldSet>
      <FieldLegend>{title}</FieldLegend>
      {rows.fields.map((row, index) => (
        <div key={row.id} className="flex items-start gap-2 border-b pb-5 last:border-0">
          <div className="grid flex-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {fields.map(({ key, label, ...input }) => (
              <ContextField
                key={key}
                name={`profile.${name}.${index}.${key}`}
                label={label}
                {...input}
              />
            ))}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="mt-7"
            aria-label={`Remove person ${index + 1} of ${title.toLowerCase()}`}
            onClick={() => rows.remove(index)}
          >
            <XIcon />
          </Button>
        </div>
      ))}
      <FieldError>{problem?.root?.message ?? problem?.message}</FieldError>
      <Button
        type="button"
        variant="outline"
        className="self-start"
        onClick={() => rows.append(empty as never)}
      >
        <PlusIcon /> {add}
      </Button>
    </FieldSet>
  )
}
