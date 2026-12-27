import type { GstForm } from "@/graphql/generated/graphql"

/** The API cannot have a dash in these names. */
export const FORM_LABELS: Record<GstForm, string> = { GSTR1: "GSTR-1", GSTR3B: "GSTR-3B" }
export const FORMS: Record<GstForm, string> = {
  GSTR1: "Sales, invoice by invoice",
  GSTR3B: "The summary, and the tax to pay",
}

export const returnPath = (gstin: string, form: GstForm, month: string) =>
  `/gst/return?gstin=${gstin}&form=${form}&month=${month}`
export const matchingPath = (gstin: string, month: string) =>
  `/gst/matching?gstin=${gstin}&month=${month}`
