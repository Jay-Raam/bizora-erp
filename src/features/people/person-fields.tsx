"use client"

import { useFormContext, useFormState } from "react-hook-form"
import { TextField } from "@/components/common/text-field"
import type { PersonInput } from "@/shared/people/people.schema"

export const EMPTY_PERSON: PersonInput = {
  name: "",
  email: "",
  phone: "",
  address: "",
  birthDate: "",
  emergencyName: "",
  emergencyPhone: "",
}

/** Works inside any form that holds a person's details. */
export function PersonFields() {
  const { control, register } = useFormContext<PersonInput>()
  const { errors } = useFormState({ control })
  return (
    <>
      <TextField
        className="sm:col-span-2"
        label="Name"
        registration={register("name")}
        error={errors.name}
      />
      <TextField
        label="Email"
        type="email"
        hint="Connects them with their sign-in, if they have one."
        registration={register("email")}
        error={errors.email}
      />
      <TextField
        label="Phone"
        type="tel"
        registration={register("phone")}
        error={errors.phone}
      />
      <TextField
        className="sm:col-span-2"
        label="Home address"
        registration={register("address")}
        error={errors.address}
      />
      <TextField
        label="Date of birth"
        type="date"
        registration={register("birthDate")}
        error={errors.birthDate}
      />
      <div className="hidden sm:block" />
      <TextField
        label="Emergency contact"
        registration={register("emergencyName")}
        error={errors.emergencyName}
      />
      <TextField
        label="Their phone"
        type="tel"
        registration={register("emergencyPhone")}
        error={errors.emergencyPhone}
      />
    </>
  )
}
