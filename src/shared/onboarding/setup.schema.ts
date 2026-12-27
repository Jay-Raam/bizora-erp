import { z } from "zod"
import { isValidGstin } from "../india"
import { profileFormSchema, profileSchema } from "../organisation/profile.schema"

/** Where a new organisation stands. Those made from inside the app are "done" at once. */
export const STAGES = ["setup", "tutorial", "checklist", "done"] as const
export type Stage = (typeof STAGES)[number]

const name = z
  .string()
  .trim()
  .min(2, "Enter the organisation name.")
  .max(80, "Use 80 characters at most.")
const gstin = z.string().trim().toUpperCase()

type Filled = {
  gstin: string
  profile: {
    legalName: string
    type: string
    email: string
    mobile: string
    address: { line1: string; city: string; stateCode: string; pin: string }
    contacts: unknown[]
  }
}

/** What has to be there before the details are locked. */
function required({ gstin, profile }: Filled, context: z.RefinementCtx) {
  const { address } = profile
  const fields: [string, string, string][] = [
    [profile.legalName, "profile.legalName", "Enter the legal name."],
    [profile.type, "profile.type", "Choose the type."],
    [address.line1, "profile.address.line1", "Enter the street."],
    [address.city, "profile.address.city", "Enter the city."],
    [address.stateCode, "profile.address.stateCode", "Choose the state."],
    [address.pin, "profile.address.pin", "Enter the PIN code."],
    [profile.email, "profile.email", "Enter the company email."],
    [profile.mobile, "profile.mobile", "Enter a mobile number."],
  ]
  for (const [value, path, message] of fields)
    if (value === "") context.addIssue({ code: "custom", path: path.split("."), message })
  if (profile.contacts.length === 0)
    context.addIssue({
      code: "custom",
      path: ["profile", "contacts"],
      message: "Add at least one contact person.",
    })
  if (gstin === "") return
  const refuse = (message: string) =>
    context.addIssue({ code: "custom", path: ["gstin"], message })
  if (!isValidGstin(gstin))
    refuse("This GSTIN has a typing mistake. Check all 15 characters.")
  else if (gstin.slice(0, 2) !== address.stateCode)
    refuse("This GSTIN belongs to a different state than the address.")
}

export const setupSchema = z
  .object({ name, gstin, profile: profileSchema })
  .superRefine(required)
export type SetupValues = z.infer<typeof setupSchema>

export const setupFormSchema = z
  .object({ name, gstin, profile: profileFormSchema })
  .superRefine(required)
export type SetupFormInput = z.input<typeof setupFormSchema>

// ---------- Numbering ----------

/** Six at most, because a GST invoice number may have 16 characters: INV/2627/0001 */
const prefix = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^([A-Z0-9-]{1,6})?$/, "Use 6 letters, numbers or hyphens at most.")

export const prefixesSchema = z.object({ invoice: prefix, po: prefix, bill: prefix })
export type Prefixes = z.infer<typeof prefixesSchema>

// ---------- The checklist ----------

export const STEP_KEYS = [
  "bank",
  "employeeSetup",
  "invoicePrefix",
  "poPrefix",
  "billPrefix",
  "roles",
  "employees",
  "approvals",
] as const
export type StepKey = (typeof STEP_KEYS)[number]

export const STEP_STATUSES = ["pending", "inProgress", "completed"] as const
export type StepStatus = (typeof STEP_STATUSES)[number]

export const STEPS: Record<StepKey, { title: string; hint: string; path: string }> = {
  bank: {
    title: "Add your bank",
    hint: "Account holder, account number, IFSC and bank name.",
    path: "/settings/organisation?show=bank",
  },
  employeeSetup: {
    title: "Employee setup",
    hint: "Add a department, and choose which extra employee details you ask for.",
    path: "/settings/organisation?show=fields",
  },
  invoicePrefix: {
    title: "Invoice number prefix",
    hint: "For every open branch.",
    path: "/settings/organisation?show=numbering",
  },
  poPrefix: {
    title: "Purchase order number prefix",
    hint: "For every open branch.",
    path: "/settings/organisation?show=numbering",
  },
  billPrefix: {
    title: "Bill number prefix",
    hint: "For every open branch.",
    path: "/settings/organisation?show=numbering",
  },
  roles: {
    title: "User roles",
    hint: "Save a role of your own, or change one of the ready ones.",
    path: "/settings/roles",
  },
  employees: {
    title: "Employees",
    hint: "Add the people who work here.",
    path: "/people/employees/new",
  },
  approvals: {
    title: "Approval flow",
    hint: "Say what needs somebody's yes, and whose.",
    path: "/settings/approval-rules",
  },
}
