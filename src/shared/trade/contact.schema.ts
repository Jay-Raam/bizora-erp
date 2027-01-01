import { z } from "zod"
import { MAX_AMOUNT } from "../money"
import { ALL_TDS_KINDS, PAN } from "../tds"
import { isValidGstin, PARTY_STATES } from "../india"

export const contactSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Enter the name.")
      .max(120, "Use 120 characters at most."),
    isCustomer: z.boolean(),
    isVendor: z.boolean(),
    gstin: z.string().trim().toUpperCase(),
    stateCode: z
      .string()
      .refine(
        (code) => PARTY_STATES.some((state) => state.code === code),
        "Choose a state."
      ),
    address: z.string().trim().max(300, "Use 300 characters at most."),
    email: z.union([z.literal(""), z.email("Enter a full email address.")]),
    phone: z.string().trim().max(20, "Use 20 characters at most."),
    termsDays: z
      .number("Enter the days.")
      .int("Use whole days.")
      .min(0, "0 or more.")
      .max(365, "365 at most."),
    /** In paise. Empty for no limit. Left out, it stays as it was. */
    creditLimit: z
      .number("Enter an amount, or leave it empty.")
      .int()
      .min(0, "0 or more.")
      .max(MAX_AMOUNT, "That is too much.")
      .nullish(),
    /** Left out, both stay as they were. */
    pan: z
      .string()
      .trim()
      .toUpperCase()
      .refine((pan) => pan === "" || PAN.test(pan), "A PAN looks like ABCPK1234F.")
      .nullish(),
    tdsKind: z.enum(ALL_TDS_KINDS).nullish(),
    /** Left out, it stays as it was. Null for the normal rates. */
    priceListId: z.uuid("Choose a price list.").nullish(),
  })
  .superRefine((contact, context) => {
    const refuse = (path: string, message: string) =>
      context.addIssue({ code: "custom", path: [path], message })
    if (!contact.isCustomer && !contact.isVendor)
      refuse("isCustomer", "Choose customer, vendor or both.")
    if (contact.gstin === "") return
    if (!isValidGstin(contact.gstin))
      refuse("gstin", "This GSTIN has a typing mistake. Check all 15 characters.")
    else if (contact.gstin.slice(0, 2) !== contact.stateCode)
      refuse("gstin", "This GSTIN belongs to a different state.")
  })

export type ContactValues = z.infer<typeof contactSchema>
