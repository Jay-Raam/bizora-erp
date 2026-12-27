"use client"

import { useDeferredValue, useState } from "react"
import { RecordSelect } from "@/components/common/record-select"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ContactsDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { stateName } from "@/shared/india"
import { PARTY, type Side } from "@/shared/trade/document-kinds"
import type { PickedRecord } from "@/shared/trade/document.schema"

export function ContactSelect({
  id,
  side,
  value,
  onChange,
  invalid,
  branchSlug,
}: {
  id: string
  /** The branch of the paper being written. Left out for every branch. */
  branchSlug?: string | null
  side: Side
  value: PickedRecord | null
  onChange: (contact: PickedRecord | null) => void
  invalid: boolean
}) {
  const { settings } = useWorkspace()
  const [search, setSearch] = useState("")
  const typed = useDeferredValue(search.trim())
  const contacts = useApi(
    ContactsDocument,
    {
      at: { ...settings.at, branch: branchSlug ?? null },
      side,
      first: 20,
      search: typed || null,
    },
    { keepPrevious: true }
  )
  const words = PARTY[side]
  return (
    <RecordSelect
      id={id}
      value={value}
      rows={contacts.data?.contacts.rows ?? []}
      loading={contacts.isFetching}
      onSearch={setSearch}
      onChange={(contact) => onChange(contact && { id: contact.id, name: contact.name })}
      detail={(contact) => stateName(contact.stateCode)}
      placeholder={`Search ${words.many.toLowerCase()}`}
      emptyText={`No ${words.one.toLowerCase()} with that name. Add one under ${words.many}.`}
      invalid={invalid}
    />
  )
}
