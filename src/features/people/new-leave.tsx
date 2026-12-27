"use client"

import { useState } from "react"
import Link from "next/link"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Button } from "@/components/ui/button"
import { Field, FieldLabel } from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { LeaveBalancesDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useGoTo } from "@/lib/use-go-to"
import { EmployeeSelect } from "./employee-select"
import { LeaveForm } from "./leave-form"

export function NewLeave() {
  const { settings, basePath } = useWorkspace()
  const { goTo, isLeaving } = useGoTo()
  const [person, setPerson] = useState<{ id: string; name: string } | null>(null)
  const query = useApi(
    LeaveBalancesDocument,
    { at: settings.at, employeeId: person?.id ?? "" },
    { enabled: person !== null }
  )
  const list = `${basePath}/people/leave`
  if (!settings.can("leave.add")) return <NoAccess what="leave" />
  return (
    <div className="flex max-w-md flex-col gap-6">
      <PageHeader
        title="Enter leave"
        description="It counts at once, unless an approval rule says otherwise."
      >
        <Button variant="ghost" asChild>
          <Link href={list}>Cancel</Link>
        </Button>
      </PageHeader>
      <Field>
        <FieldLabel htmlFor="employee">Employee</FieldLabel>
        <EmployeeSelect id="employee" value={person} onChange={setPerson} />
      </Field>
      {person && query.isPending && <Skeleton className="h-64" />}
      {person && query.isError && (
        <LoadError error={query.error} onRetry={() => query.refetch()} />
      )}
      {person && query.data && (
        <LeaveForm
          key={person.id}
          balances={query.data.leaveBalances}
          employee={person}
          isLeaving={isLeaving}
          onDone={() => goTo(list)}
        />
      )}
    </div>
  )
}
