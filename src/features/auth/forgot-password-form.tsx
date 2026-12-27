"use client"

import { useState } from "react"
import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { CircleCheckIcon } from "lucide-react"
import { useForm } from "react-hook-form"
import { z } from "zod"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import { FieldError, FieldGroup } from "@/components/ui/field"
import {
  CheckResetCodeDocument,
  RequestPasswordResetDocument,
  SetNewPasswordDocument,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { emailSchema } from "@/shared/auth/auth.schema"
import { AuthHeading } from "./auth-heading"
import { CodeForm } from "./code-form"
import { newPasswordSchema } from "./new-password-schema"

type Step = "email" | "code" | "password" | "done"

export function ForgotPasswordForm() {
  const [step, setStep] = useState<Step>("email")
  const [email, setEmail] = useState("")

  if (step === "email") {
    return (
      <EmailStep
        onDone={(value) => {
          setEmail(value)
          setStep("code")
        }}
      />
    )
  }
  if (step === "code") {
    return (
      <CodeForm
        title="Check your email"
        description={
          <>
            If <b className="font-medium text-foreground">{email}</b> has an account, a
            code is on its way. It works for 10 minutes.
          </>
        }
        submitLabel="Continue"
        onSubmit={async (code) => {
          await callApi(CheckResetCodeDocument, { code })
          setStep("password")
        }}
        onResend={() => callApi(RequestPasswordResetDocument, { email })}
        onBack={() => setStep("email")}
      />
    )
  }
  if (step === "password") return <NewPasswordStep onDone={() => setStep("done")} />

  return (
    <div className="flex flex-col items-center gap-4">
      <CircleCheckIcon className="size-8 text-primary" aria-hidden />
      <AuthHeading title="Password changed">
        You have been signed out on every device. Sign in with the new password. Your
        authenticator app still works as before.
      </AuthHeading>
      <Button size="lg" asChild className="w-full">
        <Link href="/login">Go to sign in</Link>
      </Button>
    </div>
  )
}

function EmailStep({ onDone }: { onDone: (email: string) => void }) {
  const form = useForm({
    resolver: zodResolver(z.object({ email: emailSchema })),
    defaultValues: { email: "" },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async ({ email }) => {
    try {
      await callApi(RequestPasswordResetDocument, { email })
      onDone(email)
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <form noValidate onSubmit={submit}>
      <FieldGroup>
        <AuthHeading title="Forgot password">
          Enter your email and we will send a code to set a new one.
        </AuthHeading>
        <TextField
          label="Email"
          type="email"
          autoComplete="username"
          registration={form.register("email")}
          error={errors.email}
        />
        <FieldError errors={[errors.root]} />
        <SubmitButton pending={isSubmitting}>Email me a code</SubmitButton>
        <Button variant="ghost" size="sm" asChild className="self-center">
          <Link href="/login">Back to sign in</Link>
        </Button>
      </FieldGroup>
    </form>
  )
}

function NewPasswordStep({ onDone }: { onDone: () => void }) {
  const form = useForm({
    resolver: zodResolver(newPasswordSchema),
    defaultValues: { password: "", repeat: "" },
  })
  const { errors, isSubmitting } = form.formState
  const submit = form.handleSubmit(async ({ password }) => {
    try {
      await callApi(SetNewPasswordDocument, { password })
      onDone()
    } catch (error) {
      showFormError(form, error)
    }
  })
  return (
    <form noValidate onSubmit={submit}>
      <FieldGroup>
        <AuthHeading title="Set a new password" />
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          hint="At least 12 characters, and not one you used before."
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
        <SubmitButton pending={isSubmitting}>Change password</SubmitButton>
      </FieldGroup>
    </form>
  )
}
