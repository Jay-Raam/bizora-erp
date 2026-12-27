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
import { MeDocument, ProveIdentityDocument } from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useProof } from "@/stores/proof"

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

function ProofForm({ onProved }: { onProved: () => void }) {
  const [answer, setAnswer] = useState("")
  const me = useQuery({ queryKey: ["me"], queryFn: () => callApi(MeDocument, {}) })
  const prove = useMutation({
    mutationFn: () => callApi(ProveIdentityDocument, { answer }),
    onSuccess: onProved,
  })
  const usesApp = me.data?.me.mfaOn ?? false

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
          key={String(usesApp)}
          id="proof"
          autoFocus
          type={usesApp ? "text" : "password"}
          inputMode={usesApp ? "numeric" : undefined}
          autoComplete={usesApp ? "one-time-code" : "current-password"}
          value={answer}
          disabled={me.isPending}
          aria-invalid={prove.isError}
          onChange={(event) => setAnswer(event.target.value)}
        />
        {prove.isError && <FieldError>{messageOf(prove.error)}</FieldError>}
      </Field>
      <DialogFooter className="mt-6">
        <Button type="submit" disabled={answer === "" || prove.isPending}>
          Confirm
        </Button>
      </DialogFooter>
    </form>
  )
}
