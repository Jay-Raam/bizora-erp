import { z } from "zod"
import { emailSchema } from "../auth/auth.schema"
import { ALL_PERMISSIONS, startPagesFor, withView } from "../permissions"

export const roleSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Enter the role name.")
      .max(40, "Use 40 characters at most."),
    description: z.string().trim().max(120, "Use 120 characters at most."),
    requiresMfa: z.boolean(),
    /** Empty for Home. */
    startPage: z.string(),
    // Whoever may change a page has to see it, or the page would refuse them.
    permissions: z
      .array(z.enum(ALL_PERMISSIONS))
      .min(1, "Choose at least one right.")
      .transform(withView),
  })
  .refine(
    ({ startPage, permissions }) =>
      startPage === "" ||
      startPagesFor(permissions).some((page) => page.path === startPage),
    { path: ["startPage"], message: "Choose a page that this role can open." }
  )

export const inviteSchema = z.object({
  email: emailSchema,
  roleId: z.uuid("Choose a role."),
  /** Empty for every branch. */
  branchId: z.uuid("Choose a branch.").nullable(),
})

export type RoleFormValues = z.input<typeof roleSchema>
export type RoleValues = z.output<typeof roleSchema>
export type InviteValues = z.infer<typeof inviteSchema>
