import { z } from "zod"
import { isValidGstin, STATES } from "../india"
import { phone, profileSchema } from "./profile.schema"

const nameSchema = (what: string) =>
  z
    .string()
    .trim()
    .min(2, `Enter the ${what} name.`)
    .max(80, "Use 80 characters at most.")

export const branchSchema = z
  .object({
    name: nameSchema("branch"),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]{2,5}$/, "Use 2 to 5 letters or numbers, such as CHN."),
    stateCode: z
      .string()
      .refine((code) => STATES.some((state) => state.code === code), "Choose a state."),
    gstin: z.string().trim().toUpperCase(),
    /** Printed on invoices. */
    address: z.string().trim().max(300, "Use 300 characters at most."),
    phone,
    /** Whom to ask for there. */
    contact: z.string().trim().max(100, "Use 100 characters at most."),
  })
  .superRefine(({ gstin, stateCode }, context) => {
    if (gstin === "") return
    const refuse = (message: string) =>
      context.addIssue({ code: "custom", path: ["gstin"], message })
    if (!isValidGstin(gstin))
      refuse("This GSTIN has a typing mistake. Check all 15 characters.")
    else if (gstin.slice(0, 2) !== stateCode)
      refuse("This GSTIN belongs to a different state.")
  })

export const organisationDetailsSchema = z.object({
  name: nameSchema("organisation"),
  trade: z.string().trim().max(80, "Use 80 characters at most."),
})

export const newOrganisationSchema = z.object({
  organisation: organisationDetailsSchema.extend({ profile: profileSchema.optional() }),
  branch: branchSchema,
})

/** Paths of pages. Home and the settings cannot be left out, or nobody could bring them back. */
export const hiddenMenusSchema = z
  .array(
    z.string().regex(/^\/(?!settings)[a-z-]+(\/[a-z-]+)?$/, "There is no such page.")
  )
  .max(60)
  .transform((paths) => [...new Set(paths)].sort())

export type BranchValues = z.infer<typeof branchSchema>
export type NewOrganisationValues = z.infer<typeof newOrganisationSchema>

/** "Meenakshi Textiles" becomes "meenakshi-textiles", for page addresses. */
export function toSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
  // "all" is used for the view of every branch.
  return slug === "" || slug === "all" ? `${slug || "place"}-1` : slug
}
