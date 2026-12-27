"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { PlusIcon, SmartphoneIcon } from "lucide-react"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupInput } from "@/components/ui/input-group"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Switch } from "@/components/ui/switch"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  RolePageDocument,
  SetRoleActiveDocument,
  type RolesQuery,
} from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useChange } from "@/lib/use-change"
import { isPermission } from "@/shared/permissions"

export type RoleRow = RolesQuery["roles"][number]

const countOf = (role: RoleRow) => role.permissions.filter(isPermission).length
const peopleText = (count: number) => `${count} ${count === 1 ? "person" : "people"}`

export function RoleList() {
  const { settings, canEverywhere, basePath } = useWorkspace()
  const router = useRouter()
  const list = useRemoteList<"name">({ id: "name", desc: false })
  const allowed = settings.can("role.view")
  const query = useQuery({
    queryKey: ["rolePage", settings.at, list.variables],
    queryFn: () => callApi(RolePageDocument, { at: settings.at, ...list.variables }),
    placeholderData: keepPreviousData,
    enabled: allowed,
  })
  if (!allowed) return <NoAccess what="roles" />
  const page = query.data?.rolePage

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Roles"
        description="A role says what somebody can do on each page. Give it to people for one branch or all."
      >
        {canEverywhere("role.add") && (
          <Button asChild>
            <Link href={`${basePath}/settings/roles/new`}>
              <PlusIcon /> New role
            </Link>
          </Button>
        )}
      </PageHeader>
      {query.isError ? (
        <LoadError error={query.error} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={COLUMNS}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: query.isPending,
          }}
          onOpen={(role) => router.push(`${basePath}/settings/roles/${role.id}`)}
          toolbar={
            <InputGroup className="w-full md:ml-auto md:w-64">
              <InputGroupInput
                type="search"
                aria-label="Search roles"
                placeholder="Role"
                value={list.search}
                onChange={(event) => list.setSearch(event.target.value)}
              />
            </InputGroup>
          }
          empty={<ListEmpty title="No role found" hint="Try another word." />}
          renderCompact={(role) => (
            <Item asChild className="px-1 py-3">
              <Link href={`${basePath}/settings/roles/${role.id}`}>
                <ItemContent>
                  <ItemTitle>
                    {role.name}
                    {!role.active && <Badge variant="outline">Off</Badge>}
                  </ItemTitle>
                  <ItemDescription>
                    {peopleText(role.people)}, {countOf(role)} rights
                  </ItemDescription>
                </ItemContent>
              </Link>
            </Item>
          )}
        />
      )}
    </div>
  )
}

const COLUMNS: ListColumn<RoleRow>[] = [
  {
    id: "name",
    label: "Role",
    header: "Role",
    accessorFn: (role) => role.name,
    enableHiding: false,
    cell: ({ row: { original: role } }) => (
      <div>
        <span className="flex items-center gap-2 font-medium">
          <RoleName role={role} />
          {role.requiresMfa && (
            <Badge variant="outline">
              <SmartphoneIcon /> Needs app
            </Badge>
          )}
        </span>
        <span className="text-xs text-muted-foreground">{role.description}</span>
      </div>
    ),
  },
  {
    id: "people",
    label: "People",
    header: "People",
    accessorFn: (role) => role.people,
    align: "right",
    enableSorting: false,
  },
  {
    id: "rights",
    label: "Rights",
    header: "Rights",
    accessorFn: countOf,
    align: "right",
    enableSorting: false,
  },
  {
    id: "active",
    label: "On or off",
    header: "On or off",
    accessorFn: (role) => Number(role.active),
    enableSorting: false,
    cell: ({ row }) => <ActiveSwitch role={row.original} />,
  },
]

/** A link too, so that a role can be opened without a mouse. */
function RoleName({ role }: { role: RoleRow }) {
  const { basePath } = useWorkspace()
  return (
    <Link
      href={`${basePath}/settings/roles/${role.id}`}
      onClick={(event) => event.stopPropagation()}
    >
      {role.name}
    </Link>
  )
}

/** Off takes effect on the next click of everybody who has the role. */
export function ActiveSwitch({ role }: { role: RoleRow }) {
  const { settings, canEverywhere } = useWorkspace()
  const change = useChange(SetRoleActiveDocument, "Saved")
  return (
    // The row itself opens the role, and a click on the switch must not.
    <span onClick={(event) => event.stopPropagation()}>
      <Switch
        aria-label={`${role.name} is on`}
        checked={role.active}
        disabled={!canEverywhere("role.edit") || change.isPending}
        onCheckedChange={(active) =>
          change.mutate({ at: settings.at, id: role.id, active })
        }
      />
    </span>
  )
}
