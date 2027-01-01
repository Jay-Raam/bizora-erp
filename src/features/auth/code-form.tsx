"use client"

import { useEffect, useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSeparator,
  InputOTPSlot,
} from "@/components/ui/input-otp"
import { messageOf } from "@/lib/api"
import { AuthHeading } from "./auth-heading"

const CODE_LENGTH = 6
const RESEND_AFTER_SECONDS = 60
const SLOTS =
  "*:data-[slot=input-otp-slot]:size-11 *:data-[slot=input-otp-slot]:bg-background *:data-[slot=input-otp-slot]:text-lg"

/** Six boxes for the six digits. Its label needs htmlFor="code". */
export function CodeInput({
  code,
  isWrong,
  onChange,
  onComplete,
}: {
  code: string
  isWrong: boolean
  onChange: (code: string) => void
  onComplete: (code: string) => void
}) {
  return (
    <InputOTP
      id="code"
      autoFocus
      maxLength={CODE_LENGTH}
      inputMode="numeric"
      autoComplete="one-time-code"
      value={code}
      aria-invalid={isWrong}
      onChange={onChange}
      onComplete={onComplete}
    >
      <InputOTPGroup className={SLOTS}>
        <InputOTPSlot index={0} />
        <InputOTPSlot index={1} />
        <InputOTPSlot index={2} />
      </InputOTPGroup>
      <InputOTPSeparator />
      <InputOTPGroup className={SLOTS}>
        <InputOTPSlot index={3} />
        <InputOTPSlot index={4} />
        <InputOTPSlot index={5} />
      </InputOTPGroup>
    </InputOTP>
  )
}

/** Six-digit code entry, for email codes and the authenticator app. */
export function CodeForm({
  title,
  description,
  submitLabel,
  onSubmit,
  onResend,
  onBack,
  allowRecoveryCode = false,
}: {
  title: string
  description: React.ReactNode
  submitLabel: string
  /** Checks the code. Throw to show a message. */
  onSubmit: (code: string) => Promise<unknown>
  onResend?: () => Promise<unknown>
  onBack: () => void
  allowRecoveryCode?: boolean
}) {
  const [code, setCode] = useState("")
  const [usesRecovery, setUsesRecovery] = useState(false)
  const check = useMutation({ mutationFn: onSubmit, onError: () => setCode("") })
  const done = check.isPending || check.isSuccess

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (!done) check.mutate(code)
      }}
    >
      <FieldGroup>
        <AuthHeading title={title}>{description}</AuthHeading>
        <Field data-invalid={check.isError}>
          <FieldLabel htmlFor="code">
            {usesRecovery ? "Recovery code" : "6-digit code"}
          </FieldLabel>
          {usesRecovery ? (
            <Input
              id="code"
              autoFocus
              autoComplete="off"
              className="h-10 bg-background uppercase"
              value={code}
              aria-invalid={check.isError}
              onChange={(event) => setCode(event.target.value)}
            />
          ) : (
            <CodeInput
              code={code}
              isWrong={check.isError}
              // Not disabled while checking, so the cursor is still here after a wrong code.
              onChange={(value) => !done && setCode(value)}
              onComplete={(value) => check.mutate(value)}
            />
          )}
          {check.isError && <FieldError>{messageOf(check.error)}</FieldError>}
        </Field>
        <SubmitButton pending={done}>{submitLabel}</SubmitButton>
        <div className="flex items-center justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-2.5"
            onClick={onBack}
          >
            Go back
          </Button>
          {onResend && <ResendButton onResend={onResend} />}
          {allowRecoveryCode && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-mr-2.5"
              onClick={() => {
                setUsesRecovery(!usesRecovery)
                setCode("")
                check.reset()
              }}
            >
              {usesRecovery ? "Use the app" : "Use a recovery code"}
            </Button>
          )}
        </div>
      </FieldGroup>
    </form>
  )
}

export function ResendButton({ onResend }: { onResend: () => Promise<unknown> }) {
  const [seconds, setSeconds] = useState(RESEND_AFTER_SECONDS)
  const resend = useMutation({
    mutationFn: onResend,
    onSuccess: () => setSeconds(RESEND_AFTER_SECONDS),
  })

  useEffect(() => {
    if (seconds === 0) return
    const timer = setTimeout(() => setSeconds(seconds - 1), 1000)
    return () => clearTimeout(timer)
  }, [seconds])

  const label = resend.isError ? messageOf(resend.error) : "Send a new code"
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="-mr-2.5"
      disabled={seconds > 0 || resend.isPending}
      onClick={() => resend.mutate()}
    >
      {seconds > 0 ? `Send again in ${seconds}s` : label}
    </Button>
  )
}
