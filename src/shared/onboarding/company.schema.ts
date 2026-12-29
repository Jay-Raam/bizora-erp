import { z } from "zod"
import { isValidGstin, STATES } from "../india"
import { toPaise } from "../money"

export const COMPANY_SIZES = ["1-10", "11-50", "51-200", "201-500", "500+"] as const
export type CompanySize = (typeof COMPANY_SIZES)[number]

export const REQUEST_STATUSES = ["pending", "approved", "rejected"] as const
export type RequestStatus = (typeof REQUEST_STATUSES)[number]

const isSize = (value: string) => (COMPANY_SIZES as readonly string[]).includes(value)

const text = (what: string, most: number) =>
  z
    .string()
    .trim()
    .min(2, `Enter the ${what}.`)
    .max(most, `Use ${most} characters at most.`)

const fields = {
  name: text("organisation name", 80),
  line1: text("street", 120),
  city: text("city", 80),
  stateCode: z
    .string()
    .refine((code) => STATES.some((state) => state.code === code), "Choose a state."),
  pin: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "A PIN code has 6 digits."),
  /** Empty when the company is not registered for GST. */
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .refine(
      (value) => value === "" || isValidGstin(value),
      "This GSTIN has a typing mistake. Check all 15 characters."
    ),
  size: z.enum(COMPANY_SIZES, "Choose how many people work there."),
}

/** Needs two fields, so it is checked once each of them is right by itself. */
function checkGstinState(
  { gstin, stateCode }: { gstin: string; stateCode: string },
  context: z.RefinementCtx
) {
  if (gstin === "" || gstin.slice(0, 2) === stateCode) return
  context.addIssue({
    code: "custom",
    path: ["gstin"],
    message: "This GSTIN belongs to a different state.",
  })
}

/** What the API takes about a company that asks to join. The profit is in paise. */
export const companySchema = z
  .object({ ...fields, profit: z.number().int().min(0).max(1e15).nullable() })
  .superRefine(checkGstinState)
export type CompanyValues = z.infer<typeof companySchema>

/** What the form holds: the profit is typed in rupees. */
export const companyFormSchema = z
  .object({
    ...fields,
    // The box starts empty, so the form holds any text and the choice is checked here.
    size: z
      .string()
      .refine(isSize, "Choose how many people work there.")
      .transform((size) => size as CompanySize),
    profit: z
      .string()
      .trim()
      .refine(
        (value) => value === "" || /^\d{1,12}(\.\d{1,2})?$/.test(value),
        "Enter an amount in rupees, such as 2500000."
      )
      .transform((value) => (value === "" ? null : toPaise(Number(value)))),
  })
  .superRefine(checkGstinState)
export type CompanyFormInput = z.input<typeof companyFormSchema>

export const EMPTY_COMPANY: CompanyFormInput = {
  name: "",
  line1: "",
  city: "",
  stateCode: "",
  pin: "",
  gstin: "",
  size: "",
  profit: "",
}

export const REVIEW_NOTE =
  "Your registration request will be reviewed, usually within 30 minutes."

export const rejectionSchema = z
  .string()
  .trim()
  .min(3, "Say why, so that they can correct it.")
  .max(500, "Use 500 characters at most.")

/** What the admin noted when approving. */
export const remarkSchema = z
  .string()
  .trim()
  .min(3, "Add a remark, such as what you checked.")
  .max(500, "Use 500 characters at most.")

/** An earlier request in the form again, to be corrected. */
export const toCompanyForm = ({
  profit,
  ...company
}: CompanyValues): CompanyFormInput => ({
  ...company,
  profit: profit === null ? "" : String(profit / 100),
})
