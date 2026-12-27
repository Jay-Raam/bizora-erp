"use client"

import { MonthField } from "@/components/common/month-field"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { ReturnPlace } from "./use-return-place"

/** Chooses the GSTIN and the month. */
export function PlaceFields({ place }: { place: ReturnPlace }) {
  return (
    <>
      {place.gstins.length > 1 && (
        <Field className="w-56">
          <FieldLabel htmlFor="gstin">GSTIN</FieldLabel>
          <Select
            value={place.gstin}
            onValueChange={(gstin) => place.setChosen({ gstin })}
          >
            <SelectTrigger id="gstin" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {place.gstins.map((gstin) => (
                <SelectItem key={gstin} value={gstin}>
                  {gstin}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )}
      <MonthField month={place.month} onChange={(month) => place.setChosen({ month })} />
    </>
  )
}
