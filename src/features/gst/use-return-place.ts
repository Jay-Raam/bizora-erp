"use client"

import { parseAsString, parseAsStringLiteral, useQueryStates } from "nuqs"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { addMonths, todayInIndia } from "@/shared/dates"
import { isTaxMonth, monthOf } from "@/shared/gst-returns/periods"

/** Which GSTIN, form and month the page is about, kept in the address. */
export function useReturnPlace() {
  const { branches } = useWorkspace()
  const [chosen, setChosen] = useQueryStates({
    gstin: parseAsString,
    form: parseAsStringLiteral(["GSTR1", "GSTR3B"] as const).withDefault("GSTR1"),
    month: parseAsString,
  })
  const gstins = [...new Set(branches.flatMap((branch) => branch.gstin ?? []))].sort()
  // The month before this one is the one people work on.
  const usual = monthOf(addMonths(`${monthOf(todayInIndia())}-01`, -1))
  return {
    gstins,
    gstin: chosen.gstin && gstins.includes(chosen.gstin) ? chosen.gstin : gstins[0],
    form: chosen.form,
    month: chosen.month && isTaxMonth(chosen.month) ? chosen.month : usual,
    setChosen: (
      next: Partial<{ gstin: string; form: "GSTR1" | "GSTR3B"; month: string }>
    ) => void setChosen(next),
  }
}

export type ReturnPlace = ReturnType<typeof useReturnPlace>
