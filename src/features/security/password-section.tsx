"use client"

import { useState } from "react"
import { zodResolver } from "@hookform/resolvers/zod"
import { useForm } from "react-hook-form"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import { FieldError, FieldGroup } from "@/components/ui/field"
import { ChangePasswordDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useRefresh } from "@/lib/use-change"
import { newPasswordSchema } from "@/features/auth/new-password-schema"

export function PasswordSection() {
  const [open, setOpen] = useState(false)
  return (
    <section>
      <h2 className="mb-1 text-lg font-semibold tracking-tight">Password</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Changing it signs you out on every other device.
      </p>
      {open ? (
        <PasswordForm onDone={() => setOpen(false)} />
      ) : (
        <Button variant="outline" className="bg-background" onClick={() => setOpen(true)}>
          Change password
        </Button>
      )}
    </section>
  )
}

function PasswordForm({ onDone }: { onDone: () => void }) {
  const refresh = useRefresh()
  const form = useForm({
    resolver: zodResolver(newPasswordSchema),
    defaultValues: { password: "", repeat: "" },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async ({ password }) => {
    try {
      await callApi(ChangePasswordDocument, { next: password }, { proveBy: "email" })
      toast.success("Password changed")
      onDone()
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <form noValidate onSubmit={submit} className="max-w-sm">
      <FieldGroup>
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters. Not one you used before."
          registration={form.register("password")}
          error={errors.password}
        />
        <TextField
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          registration={form.register("repeat")}
          error={errors.repeat}
        />
        <FieldError errors={[errors.root]} />
        <div className="flex gap-2">
          <SubmitButton size="default" pending={isSubmitting}>
            Change password
          </SubmitButton>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </FieldGroup>
    </form>
  )
}
