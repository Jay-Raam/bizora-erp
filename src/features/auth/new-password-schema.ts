import { z } from "zod"
import { passwordSchema } from "@/shared/auth/auth.schema"

export const newPasswordSchema = z
  .object({ password: passwordSchema, repeat: z.string() })
  .refine((form) => form.password === form.repeat, {
    path: ["repeat"],
    message: "The two passwords are different.",
  })
