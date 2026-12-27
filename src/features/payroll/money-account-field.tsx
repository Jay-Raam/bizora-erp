"use client"

import { useEffect } from "react"
import { Field, FieldLabel } from "@/components/ui/field"
import { Choice } from "@/features/settings/choice"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { AccountChoicesDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"

/** Chooses a bank or cash account. The bank is chosen until someone picks another. */
export function MoneyAccountField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (id: string) => void
}) {
  const { at } = useWorkspace().settings
  const { data } = useApi(AccountChoicesDocument, { at, purpose: "money" })
  const accounts = data?.accountChoices ?? []
  const usual = (accounts.find((account) => account.name === "Bank") ?? accounts[0])?.id
  useEffect(() => {
    if (!value && usual) onChange(usual)
  }, [value, usual, onChange])
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <Choice
        label={label}
        value={value}
        onChange={onChange}
        options={accounts.map((account) => ({ value: account.id, label: account.name }))}
      />
    </Field>
  )
}
