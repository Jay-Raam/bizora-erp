"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SubmitButton } from "@/components/common/submit-button"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ApiKeysDocument,
  CreateApiKeyDocument,
  RevokeApiKeyDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useChange, useRefresh } from "@/lib/use-change"
import { formatDate } from "@/shared/dates"

const dayOf = (moment: string) => formatDate(moment.slice(0, 10))

export function AccessKeys() {
  const { settings, canEverywhere } = useWorkspace()
  const allowed = canEverywhere("apiKey.view")
  const query = useApi(ApiKeysDocument, { at: settings.at }, { enabled: allowed })
  const revoke = useChange(RevokeApiKeyDocument, "Key switched off")
  if (!allowed) return <NoAccess what="access keys" />

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        title="Access keys"
        description="Let other software read your customers, vendors, items, invoices and bills. A key can change nothing, and sees only what its maker may see."
      />
      {canEverywhere("apiKey.add") && <NewKey />}
      {query.isPending && <Skeleton className="h-32" />}
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      <ul className="flex flex-col divide-y">
        {query.data?.apiKeys.map((key) => (
          <li key={key.id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0 text-sm">
              <p className="font-medium">{key.name}</p>
              <p className="text-muted-foreground">
                {key.starts}…, made by {key.madeBy ?? "someone who left"} on{" "}
                {dayOf(key.createdAt)}.{" "}
                {key.lastUsedAt ? `Last used ${dayOf(key.lastUsedAt)}.` : "Never used."}
              </p>
            </div>
            {canEverywhere("apiKey.delete") && (
              <ConfirmButton
                label="Switch off"
                title={`Switch off ${key.name}?`}
                description="Software that uses it stops at once."
                confirmLabel="Switch off"
                disabled={revoke.isPending}
                onConfirm={() => revoke.mutate({ at: settings.at, id: key.id })}
              />
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function NewKey() {
  const { settings } = useWorkspace()
  const [name, setName] = useState("")
  /** Shown once, right after it is made. */
  const [key, setKey] = useState("")
  const refresh = useRefresh()
  const make = useMutation({
    mutationFn: () => callApi(CreateApiKeyDocument, { at: settings.at, name }),
    onSuccess: async ({ createApiKey }) => {
      setKey(createApiKey)
      setName("")
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  const address = typeof window === "undefined" ? "" : window.location.origin

  return (
    <div className="flex flex-col gap-4">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          if (name.trim().length >= 3) make.mutate()
        }}
      >
        <Field className="min-w-56 flex-1">
          <FieldLabel htmlFor="key-name">What the key is for</FieldLabel>
          <Input
            id="key-name"
            placeholder="Our accountant's software"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
        <SubmitButton
          size="default"
          pending={make.isPending}
          disabled={make.isPending || name.trim().length < 3}
        >
          Make a key
        </SubmitButton>
      </form>
      {key && (
        <Alert>
          <AlertTitle>Copy this key now. It is not shown again.</AlertTitle>
          <AlertDescription className="flex flex-col items-start gap-3">
            <code className="block w-full font-mono text-xs break-all">{key}</code>
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                await navigator.clipboard.writeText(key)
                toast.success("Copied")
              }}
            >
              Copy
            </Button>
            <span>
              Read with: GET {address}/api/v1/invoices and the header Authorization:
              Bearer followed by the key. Also customers, vendors, items and bills.
              Amounts are in paise.
            </span>
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}
