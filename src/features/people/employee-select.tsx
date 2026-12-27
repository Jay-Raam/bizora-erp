"use client"

import { useDeferredValue, useState } from "react"
import { RecordSelect } from "@/components/common/record-select"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { EmployeesDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"

type Picked = { id: string; name: string }

/** Finds one employee by name or code. Not for use inside a Dialog, see RecordSelect. */
export function EmployeeSelect({
  id,
  value,
  onChange,
  invalid = false,
}: {
  id: string
  value: Picked | null
  onChange: (person: Picked | null) => void
  invalid?: boolean
}) {
  const { at } = useWorkspace().settings
  const [search, setSearch] = useState("")
  const typed = useDeferredValue(search.trim())
  const found = useApi(
    EmployeesDocument,
    { at, first: 20, search: typed || null },
    { keepPrevious: true }
  )
  return (
    <RecordSelect
      id={id}
      value={value}
      rows={found.data?.employees.rows ?? []}
      loading={found.isFetching}
      onSearch={setSearch}
      onChange={(person) => onChange(person && { id: person.id, name: person.name })}
      detail={(person) => person.jobTitle}
      placeholder="Search employees"
      emptyText="Nobody with that name."
      invalid={invalid}
    />
  )
}
