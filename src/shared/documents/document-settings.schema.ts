import { z } from "zod"

export const USUAL_COLOR = "#0a2e90"
/** Quotes, invoices and orders have their own terms. Notes use those of invoices, bills have none. */
export const TERM_KINDS = ["invoice", "quote", "purchaseOrder"] as const
export type TermKind = (typeof TERM_KINDS)[number]
export type Terms = Record<TermKind, string>

const line = (most: number) =>
  z.string().trim().max(most, `Use ${most} characters at most.`)
const longText = line(2_000)

/** How bright a color looks, from 0 to 1, as the WCAG counts it. */
function brightness(color: string): number {
  const [red, green, blue] = [1, 3, 5]
    .map((start) => parseInt(color.slice(start, start + 2), 16) / 255)
    .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}
export const isDarkEnough = (color: string) => 1.05 / (brightness(color) + 0.05) >= 4.5

export const paymentDetailsSchema = z
  .object({
    accountName: line(100),
    bankName: line(100),
    accountNumber: z
      .string()
      .trim()
      .transform((text) => text.replace(/[\s-]/g, "")),
    ifsc: z.string().trim().toUpperCase(),
    upi: line(80),
  })
  .superRefine((values, context) => {
    const refuse = (field: string, message: string) =>
      context.addIssue({ code: "custom", path: [field], message })
    const { accountName, bankName, accountNumber, ifsc, upi } = values
    if (upi !== "" && !/^[\w.-]{2,}@[a-z][a-z0-9]+$/i.test(upi))
      refuse("upi", "A UPI address looks like name@bank.")
    if ([accountName, bankName, accountNumber, ifsc].every((value) => value === ""))
      return
    if (accountName === "") refuse("accountName", "Enter the name of the account.")
    if (bankName === "") refuse("bankName", "Enter the bank.")
    if (!/^[A-Z0-9]{6,20}$/i.test(accountNumber))
      refuse("accountNumber", "Enter the account number, 6 to 20 characters.")
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc))
      refuse("ifsc", "An IFSC has 11 characters, such as SBIN0001234.")
  })
export type PaymentDetails = z.infer<typeof paymentDetailsSchema>
export const hasPaymentDetails = (values: PaymentDetails) =>
  values.accountNumber !== "" || values.upi !== ""

export const paperSchema = z.object({
  color: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^#[0-9a-f]{6}$/, "Enter a color such as #0a2e90.")
    .refine(isDarkEnough, "Choose a darker color, so that white text on it can be read."),
  thanks: line(200),
  terms: z.object({ invoice: longText, quote: longText, purchaseOrder: longText }),
  signatoryName: line(100),
  signatoryTitle: line(100),
})
export type PaperSettings = z.infer<typeof paperSchema>

export type DocumentSettings = PaperSettings & { payment: PaymentDetails }

/** What a company has before it changes anything. */
export const FIRST_SETTINGS: DocumentSettings = {
  color: USUAL_COLOR,
  thanks: "Thanks for your business.",
  terms: { invoice: "", quote: "", purchaseOrder: "" },
  signatoryName: "",
  signatoryTitle: "",
  payment: { accountName: "", bankName: "", accountNumber: "", ifsc: "", upi: "" },
}
