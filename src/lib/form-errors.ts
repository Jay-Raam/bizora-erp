import type { FieldValues, Path, UseFormReturn } from "react-hook-form"
import { ApiError, messageOf } from "./api"

/** Shows an API problem on the field it is about, or above the buttons when it is about no field. */
export function showFormError<Values extends FieldValues, Output>(
  form: UseFormReturn<Values, unknown, Output>,
  error: unknown,
  prefix = ""
) {
  const message = messageOf(error)
  const field =
    error instanceof ApiError && error.field ? `${prefix}${error.field}` : undefined
  const isOnForm =
    field !== undefined &&
    form.getFieldState(field as Path<Values>) &&
    field in flatten(form.getValues())
  form.setError(
    isOnForm ? (field as Path<Values>) : "root",
    { message },
    { shouldFocus: isOnForm }
  )
}

function flatten(values: object, prefix = ""): Record<string, true> {
  return Object.entries(values).reduce<Record<string, true>>((all, [key, value]) => {
    const path = prefix + key
    const isGroup = typeof value === "object" && value !== null && !Array.isArray(value)
    return { ...all, [path]: true, ...(isGroup && flatten(value, `${path}.`)) }
  }, {})
}
