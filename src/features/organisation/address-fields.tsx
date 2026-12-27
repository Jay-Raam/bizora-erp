import { useFormContext } from "react-hook-form"
import { ContextField } from "@/components/common/context-field"
import { SelectField } from "@/components/common/select-field"
import { STATES } from "@/shared/india"

const NONE = "none"
const STATE_OPTIONS = [
  { value: NONE, label: "Not chosen" },
  ...STATES.map((state) => ({ value: state.code, label: state.name })),
]

/** `prefix` is where the address stands in the form, such as "profile.address". */
export function AddressFields({
  prefix,
  readOnly = false,
}: {
  prefix: string
  readOnly?: boolean
}) {
  const { control } = useFormContext()
  const at = (field: string) => `${prefix}.${field}`
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <ContextField name={at("door")} label="Door number" readOnly={readOnly} />
      <ContextField name={at("line1")} label="Street" readOnly={readOnly} />
      <ContextField
        name={at("line2")}
        label="More, such as the building"
        readOnly={readOnly}
      />
      <ContextField name={at("area")} label="Area" readOnly={readOnly} />
      <ContextField name={at("city")} label="City" readOnly={readOnly} />
      <ContextField name={at("district")} label="District" readOnly={readOnly} />
      <SelectField
        control={control}
        name={at("stateCode")}
        label="State of the address"
        emptyValue={NONE}
        options={STATE_OPTIONS}
      />
      <ContextField name={at("pin")} label="PIN code" readOnly={readOnly} />
      <ContextField name={at("country")} label="Country" readOnly={readOnly} />
    </div>
  )
}
