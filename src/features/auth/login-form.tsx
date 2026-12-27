"use client"

import { useState } from "react"
import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { LockIcon, MailIcon } from "lucide-react"
import { useForm } from "react-hook-form"
import { z } from "zod"
import { SubmitButton } from "@/components/common/submit-button"
import { FieldError, FieldGroup } from "@/components/ui/field"
import { Separator } from "@/components/ui/separator"
import {
  FinishSecondStepDocument,
  RequestSignInCodeDocument,
  SignInWithCodeDocument,
  SignInWithPasswordDocument,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { openFresh } from "@/lib/open-fresh"
import { showFormError } from "@/lib/form-errors"
import { APP_NAME } from "@/shared/app"
import { emailSchema } from "@/shared/auth/auth.schema"
import { AuthField } from "./auth-field"
import { AuthHeading } from "./auth-heading"
import { CodeForm } from "./code-form"
import { PasskeyButton } from "./passkey-button"

type Step = "details" | "email-code" | "authenticator"

/** The password may stay empty, for people who ask for a code by email instead. */
const schema = z.object({ email: emailSchema, password: z.string() })

/** Email code or password first, then the authenticator app if the person has one. */
export function LoginForm({ back }: { back: string | null }) {
  const enter = () => openFresh(back ?? "/organisations")
  const [step, setStep] = useState<Step>("details")
  const [asking, setAsking] = useState<"password" | "code">("password")
  const form = useForm({
    resolver: zodResolver(schema),
    defaultValues: { email: "", password: "" },
  })
  const { errors, isSubmitting } = form.formState
  const continueOrEnter = (needsApp: boolean) =>
    needsApp ? setStep("authenticator") : enter()

  if (step === "email-code") {
    const email = form.getValues("email")
    return (
      <CodeForm
        key="email-code"
        title="Check your email"
        description={
          <>
            If <b className="font-medium text-foreground">{email}</b> has an account, a
            code is on its way. It works for 10 minutes. Never share it with anyone.
          </>
        }
        submitLabel="Continue"
        onSubmit={async (code) =>
          continueOrEnter(
            (await callApi(SignInWithCodeDocument, { code })).signInWithCode
          )
        }
        onResend={() => callApi(RequestSignInCodeDocument, { email })}
        onBack={() => setStep("details")}
      />
    )
  }

  if (step === "authenticator") {
    return (
      <CodeForm
        key="authenticator"
        title="Confirm it's you"
        description="Enter the code from your authenticator app."
        submitLabel="Sign in"
        allowRecoveryCode
        onSubmit={async (code) => {
          await callApi(FinishSecondStepDocument, { code })
          enter()
        }}
        onBack={() => setStep("details")}
      />
    )
  }

  const signIn = form.handleSubmit(async ({ email, password }) => {
    setAsking("password")
    if (password === "")
      return form.setError(
        "password",
        { message: "Enter your password." },
        { shouldFocus: true }
      )
    try {
      continueOrEnter(
        (await callApi(SignInWithPasswordDocument, { email, password }))
          .signInWithPassword
      )
    } catch (error) {
      showFormError(form, error)
    }
  })

  const sendCode = form.handleSubmit(async ({ email }) => {
    setAsking("code")
    try {
      await callApi(RequestSignInCodeDocument, { email })
      setStep("email-code")
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <form noValidate onSubmit={signIn}>
      <FieldGroup>
        <AuthHeading title={`Welcome to ${APP_NAME}`}>
          Accounting, stock, people and payroll for every branch of your company.
        </AuthHeading>
        <AuthField
          icon={MailIcon}
          label="Email"
          placeholder="Work email"
          type="email"
          autoComplete="username"
          registration={form.register("email")}
          error={errors.email}
        />
        <div className="flex flex-col gap-2">
          <AuthField
            icon={LockIcon}
            label="Password"
            type="password"
            autoComplete="current-password"
            registration={form.register("password")}
            error={errors.password}
          />
          <Link
            href="/forgot-password"
            className="self-end px-2 text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            Forgot password?
          </Link>
        </div>
        <FieldError errors={[errors.root]} />
        <SubmitButton
          pending={isSubmitting && asking === "password"}
          disabled={isSubmitting}
        >
          Sign in
        </SubmitButton>
        <Separator />
        <SubmitButton
          type="button"
          variant="outline"
          className="border-transparent bg-(--auth-field) dark:bg-(--auth-field)"
          pending={isSubmitting && asking === "code"}
          disabled={isSubmitting}
          onClick={sendCode}
        >
          <MailIcon /> Email me a sign-in code
        </SubmitButton>
        <PasskeyButton onDone={enter} />
        <p className="text-center text-muted-foreground">
          Don&apos;t have an account?{" "}
          <Link
            href="/register"
            className="font-semibold text-foreground underline-offset-4 hover:underline"
          >
            Sign Up
          </Link>
        </p>
      </FieldGroup>
    </form>
  )
}
