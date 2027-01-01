"use client"

import { useState } from "react"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import {
  MeDocument,
  ProveIdentityDocument,
  ProveWithCodeDocument,
  RequestProofCodeDocument,
} from "@/graphql/generated/graphql"
import { ApiError, callApi, messageOf } from "@/lib/api"
import { useProof } from "@/stores/proof"
import { CodeInput, ResendButton } from "./code-form"

/** Appears by itself when the API asks a person to confirm who they are before something sensitive. */
export function ProofDialog() {
  const { waiting, finish } = useProof()
  return (
    <Dialog open={waiting !== null} onOpenChange={(open) => !open && finish(false)}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Confirm it&apos;s you</DialogTitle>
          <DialogDescription>
            This protects sensitive changes if you leave your screen open.
          </DialogDescription>
        </DialogHeader>
        <ProofForm onProved={() => finish(true)} />
      </DialogContent>
    </Dialog>
  )
}

type Props = { onProved: () => void }

/** The app when there is one, otherwise a code by email or the password. */
function ProofForm({ onProved }: Props) {
  const [by, setBy] = useState(useProof((state) => state.by))
  const me = useQuery({ queryKey: ["me"], queryFn: () => callApi(MeDocument, {}) })
  if (me.isPending) return <Spinner className="mx-auto my-6" />
  if (me.data?.me.mfaOn) return <AnswerForm usesApp onProved={onProved} />
  return by === "email" ? (
    <EmailCodeForm onProved={onProved} onPassword={() => setBy("password")} />
  ) : (
    <AnswerForm onProved={onProved} onEmail={() => setBy("email")} />
  )
}

function AnswerForm({
  usesApp = false,
  onProved,
  onEmail,
}: Props & { usesApp?: boolean; onEmail?: () => void }) {
  const [answer, setAnswer] = useState("")
  const prove = useMutation({
    mutationFn: () => callApi(ProveIdentityDocument, { answer }),
    onSuccess: onProved,
  })
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        prove.mutate()
      }}
    >
      <Field data-invalid={prove.isError}>
        <FieldLabel htmlFor="proof">
          {usesApp ? "Code from your authenticator app" : "Password"}
        </FieldLabel>
        <Input
          id="proof"
          autoFocus
          type={usesApp ? "text" : "password"}
          inputMode={usesApp ? "numeric" : undefined}
          autoComplete={usesApp ? "one-time-code" : "current-password"}
          value={answer}
          aria-invalid={prove.isError}
          onChange={(event) => setAnswer(event.target.value)}
        />
        {prove.isError && <FieldError>{messageOf(prove.error)}</FieldError>}
      </Field>
      <DialogFooter className="mt-6">
        {onEmail && (
          <Button type="button" variant="ghost" className="sm:mr-auto" onClick={onEmail}>
            Email me a code instead
          </Button>
        )}
        <Button type="submit" disabled={answer === "" || prove.isPending}>
          Confirm
        </Button>
      </DialogFooter>
    </form>
  )
}

const askForCode = () => callApi(RequestProofCodeDocument, {})

/** Sends the code as soon as it opens. */
function EmailCodeForm({ onProved, onPassword }: Props & { onPassword: () => void }) {
  const [code, setCode] = useState("")
  const sent = useQuery({
    queryKey: ["code to prove it"],
    queryFn: askForCode,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnMount: false,
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  })
  const prove = useMutation({
    mutationFn: (typed: string) => callApi(ProveWithCodeDocument, { code: typed }),
    onSuccess: onProved,
    onError: () => setCode(""),
  })
  // Opened twice within a minute: the code from before is still good.
  const isAlreadySent =
    sent.error instanceof ApiError && sent.error.code === "TOO_MANY_REQUESTS"
  const toPassword = (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="-ml-2.5"
      onClick={onPassword}
    >
      Use my password
    </Button>
  )
  if (sent.isPending) return <Spinner className="mx-auto my-6" />
  if (sent.isError && !isAlreadySent)
    return (
      <div className="flex flex-col items-start gap-4">
        <FieldError>{messageOf(sent.error)}</FieldError>
        {toPassword}
      </div>
    )
  return (
    <div>
      <Field data-invalid={prove.isError}>
        <FieldLabel htmlFor="code">6-digit code</FieldLabel>
        <CodeInput
          code={code}
          isWrong={prove.isError}
          onChange={(value) => !prove.isPending && setCode(value)}
          onComplete={(value) => prove.mutate(value)}
        />
        {prove.isError ? (
          <FieldError>{messageOf(prove.error)}</FieldError>
        ) : (
          <p className="text-sm text-muted-foreground">
            {isAlreadySent
              ? "We sent a code to your email a short while ago. It works for 10 minutes."
              : "We sent it to your email. It works for 10 minutes."}
          </p>
        )}
      </Field>
      <div className="mt-4 flex items-center justify-between">
        {toPassword}
        <ResendButton onResend={askForCode} />
      </div>
    </div>
  )
}
