"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { startRegistration } from "@simplewebauthn/browser"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { LoadError } from "@/components/common/load-error"
import { SubmitButton } from "@/components/common/submit-button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  FinishPasskeyDocument,
  MyPasskeysDocument,
  RemovePasskeyDocument,
  StartPasskeyDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useChange, useRefresh } from "@/lib/use-change"
import { formatDate } from "@/shared/dates"

const dayOf = (moment: string) => formatDate(moment.slice(0, 10))

export function PasskeySection() {
  const query = useApi(MyPasskeysDocument, {})
  const remove = useChange(RemovePasskeyDocument, "Passkey removed")
  const refresh = useRefresh()
  const [name, setName] = useState("")
  const add = useMutation({
    mutationFn: async () => {
      const { startPasskey } = await callApi(StartPasskeyDocument, {})
      const answer = await startRegistration({ optionsJSON: JSON.parse(startPasskey) })
      await callApi(FinishPasskeyDocument, {
        answer: JSON.stringify(answer),
        name: name.trim(),
      })
    },
    onSuccess: async () => {
      toast.success("Passkey added")
      setName("")
      await refresh()
    },
    onError: (error) => {
      if (error.name !== "NotAllowedError") toast.error(messageOf(error))
    },
  })

  return (
    <section>
      <h2 className="mb-1 text-lg font-semibold tracking-tight">Passkeys</h2>
      <p className="mb-4 text-sm text-muted-foreground">
        Sign in with the fingerprint, face or PIN of your phone or computer. Nothing to
        type, and nothing that can be stolen by a false website.
      </p>
      {query.isPending && <Skeleton className="h-16" />}
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      <ul className="mb-3 flex flex-col divide-y">
        {query.data?.myPasskeys.map((passkey) => (
          <li key={passkey.id} className="flex items-center justify-between gap-3 py-2">
            <div className="text-sm">
              <p className="font-medium">{passkey.name}</p>
              <p className="text-muted-foreground">
                Added {dayOf(passkey.createdAt)}
                {passkey.lastUsedAt && `, last used ${dayOf(passkey.lastUsedAt)}`}
              </p>
            </div>
            <ConfirmButton
              label="Remove"
              title={`Remove ${passkey.name}?`}
              description="It can no longer sign in here."
              confirmLabel="Remove"
              disabled={remove.isPending}
              onConfirm={() => remove.mutate({ id: passkey.id })}
            />
          </li>
        ))}
      </ul>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (name.trim().length >= 2) add.mutate()
        }}
      >
        <Field className="min-w-48 flex-1">
          <FieldLabel htmlFor="passkey-name">Name of this device</FieldLabel>
          <Input
            id="passkey-name"
            placeholder="My phone"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <SubmitButton
          size="default"
          pending={add.isPending}
          disabled={add.isPending || name.trim().length < 2}
        >
          Add a passkey
        </SubmitButton>
      </form>
    </section>
  )
}
