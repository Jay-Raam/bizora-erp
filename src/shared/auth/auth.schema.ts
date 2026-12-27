import { z } from "zod"

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "That email address is too long.")
  .pipe(z.email("Enter a full email address, such as name@company.com."))

export const passwordSchema = z
  .string()
  .min(12, "Use at least 12 characters.")
  .max(128, "Use 128 characters at most.")

export const codeSchema = z.string().regex(/^\d{6}$/, "Enter all 6 digits.")

export const personNameSchema = z
  .string()
  .trim()
  .min(2, "Enter your name.")
  .max(100, "Use 100 characters at most.")

export const registerSchema = z
  .object({ name: personNameSchema, email: emailSchema, password: passwordSchema })
  .refine((form) => !form.password.toLowerCase().includes(form.email.split("@")[0]), {
    path: ["password"],
    message: "Do not use your email name in the password.",
  })

export type RegisterValues = z.infer<typeof registerSchema>
