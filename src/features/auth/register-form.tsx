"use client"

import { useState } from "react"
import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { LockIcon, MailIcon, UserIcon } from "lucide-react"
import { FormProvider, useForm } from "react-hook-form"
import { z } from "zod"
import { SubmitButton } from "@/components/common/submit-button"
import { FieldError, FieldGroup } from "@/components/ui/field"
import { CompanyFields } from "@/features/onboarding/company-fields"
import { RequestSent } from "@/features/onboarding/request-sent"
import {
  FinishRegistrationDocument,
  RequestRegistrationDocument,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { openFresh } from "@/lib/open-fresh"
import { showFormError } from "@/lib/form-errors"
import { registerSchema } from "@/shared/auth/auth.schema"
import {
  companyFormSchema,
  EMPTY_COMPANY,
  REVIEW_NOTE,
} from "@/shared/onboarding/company.schema"
import { AuthField } from "./auth-field"
import { AuthHeading } from "./auth-heading"
import { CodeForm } from "./code-form"

const invitedSchema = registerSchema.safeExtend({
  company: z.any().transform(() => null),
})
const companyAccountSchema = registerSchema.safeExtend({ company: companyFormSchema })

type Input = z.input<typeof companyAccountSchema>
type Output = z.output<typeof companyAccountSchema> | z.output<typeof invitedSchema>

/** A new company sends a request with it. Somebody who was invited only needs an account. */
export function RegisterForm({ invited }: { invited: boolean }) {
  const [step, setStep] = useState<"form" | "code" | "waiting">("form")
  const form = useForm<Input, unknown, Output>({
    resolver: zodResolver(invited ? invitedSchema : companyAccountSchema),
    defaultValues: { name: "", email: "", password: "", company: EMPTY_COMPANY },
  })
  const { errors, isSubmitting } = form.formState

  async function send(values: Output) {
    await callApi(RequestRegistrationDocument, values)
    setStep("code")
  }

  if (step === "waiting") return <RequestSent email={form.getValues("email")} />

  if (step === "code") {
    return (
      <CodeForm
        title="Confirm your email"
        description={
          <>
            We sent a message to{" "}
            <b className="font-medium text-foreground">{form.getValues("email")}</b>.
            Enter the code from it. It works for 10 minutes.
          </>
        }
        submitLabel={invited ? "Create account" : "Send request"}
        onSubmit={async (code) => {
          const { finishRegistration: waiting } = await callApi(
            FinishRegistrationDocument,
            { code }
          )
          if (waiting) setStep("waiting")
          else openFresh("/organisations")
        }}
        onResend={() => form.handleSubmit(send)()}
        onBack={() => setStep("form")}
      />
    )
  }

  const submit = form.handleSubmit(async (values) => {
    try {
      await send(values)
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <FormProvider {...form}>
      <form noValidate onSubmit={submit}>
        <FieldGroup>
          <AuthHeading title={invited ? "Create your account" : "Register your company"}>
            {invited
              ? "You were invited. Make an account to join your company."
              : "Tell us who you are. We open your books once your request is approved."}
          </AuthHeading>
          <AuthField
            icon={UserIcon}
            label="Your name"
            autoComplete="name"
            registration={form.register("name")}
            error={errors.name}
          />
          <AuthField
            icon={MailIcon}
            label="Work email"
            type="email"
            autoComplete="username"
            registration={form.register("email")}
            error={errors.email}
          />
          <AuthField
            icon={LockIcon}
            label="Password"
            placeholder="Password, 12 characters or more"
            type="password"
            autoComplete="new-password"
            registration={form.register("password")}
            error={errors.password}
          />
          {!invited && <CompanyFields />}
          <FieldError errors={[errors.root]} />
          <SubmitButton pending={isSubmitting}>Continue</SubmitButton>
          {!invited && (
            <p className="text-center text-sm text-muted-foreground">{REVIEW_NOTE}</p>
          )}
          <p className="text-center text-muted-foreground">
            Already have an account?{" "}
            <Link
              href="/login"
              className="font-semibold text-foreground underline-offset-4 hover:underline"
            >
              Sign In
            </Link>
          </p>
          <p className="text-center text-sm text-muted-foreground">
            {invited ? "Setting up a new company? " : "Were you invited to a company? "}
            <Link
              href={invited ? "/register" : "/register?invited=1"}
              className="font-medium text-foreground underline underline-offset-4"
            >
              {invited ? "Register your organisation" : "Create only your account"}
            </Link>
          </p>
        </FieldGroup>
      </form>
    </FormProvider>
  )
}
