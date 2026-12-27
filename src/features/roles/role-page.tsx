"use client"

import Link from "next/link"
import { CopyIcon, PencilIcon } from "lucide-react"
import { parseAsStringLiteral, useQueryState } from "nuqs"
import { BackLink } from "@/components/common/back-link"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DividedList } from "@/components/common/divided-list"
import { Facts } from "@/components/common/facts"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Button } from "@/components/ui/button"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { RecordHistory } from "@/features/history/record-history"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { DeleteRoleDocument, RolePeopleDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { formatMoment } from "@/shared/moments"
import {
  historyRights,
  isPermission,
  rightFor,
  startPagesFor,
  type Permission,
} from "@/shared/permissions"
import { ActiveSwitch, type RoleRow } from "./role-list"
import { groupsOf } from "./groups"
import { RightsTable } from "./rights-table"
import { useRoles } from "./use-roles"

const TABS = ["rights", "people", "history"] as const

export function RolePage({ id }: { id: string }) {
  const { settings, basePath } = useWorkspace()
  const roles = useRoles()
  const [tab, setTab] = useQueryState(
    "show",
    parseAsStringLiteral(TABS).withDefault("rights")
  )
  if (!settings.can("role.view")) return <NoAccess what="roles" />
  if (roles.isPending) return <Skeleton className="h-96" />
  if (roles.isError)
    return <LoadError error={roles.error} onRetry={() => roles.refetch()} />
  const role = roles.data.find((entry) => entry.id === id)
  if (!role)
    return <ListEmpty title="This role is not here" hint="It may have been deleted." />
  const rights = role.permissions.filter(isPermission)

  return (
    <div className="flex flex-col gap-8">
      <div>
        <BackLink href={`${basePath}/settings/roles`}>Roles</BackLink>
        <PageHeader title={role.name} description={role.description}>
          <Actions role={role} />
        </PageHeader>
      </div>
      <Facts
        facts={[
          { label: "On or off", value: <ActiveSwitch role={role} /> },
          { label: "First page", value: pageName(role.startPage, rights) },
          {
            label: "Authenticator app",
            value: role.requiresMfa ? "Has to be used" : "Not needed for this role",
          },
        ]}
      />
      <Tabs value={tab} onValueChange={(value) => setTab(value as (typeof TABS)[number])}>
        <TabsList>
          <TabsTrigger value="rights">Rights</TabsTrigger>
          <TabsTrigger value="people">People ({role.people})</TabsTrigger>
          {historyRights("role").some((right) => settings.can(right)) && (
            <TabsTrigger value="history">History</TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="rights" className="mt-4">
          {rights.length === 0 ? (
            <ListEmpty
              title="No rights"
              hint="People with this role see only their own work: check-ins, leave and payslips."
            />
          ) : (
            <RightsTable
              groups={groupsOf((page) =>
                rights.some((right) => right.startsWith(`${page}.`))
              )}
              chosen={rights}
            />
          )}
        </TabsContent>
        <TabsContent value="people" className="mt-4">
          <People id={role.id} />
        </TabsContent>
        <TabsContent value="history" className="mt-4">
          <RecordHistory entityType="role" entityId={role.id} />
        </TabsContent>
      </Tabs>
    </div>
  )
}

const pageName = (path: string, rights: Permission[]) =>
  startPagesFor(rights).find((page) => page.path === path)?.label ?? "Home"

function Actions({ role }: { role: RoleRow }) {
  const { settings, canEverywhere, basePath } = useWorkspace()
  const { goTo } = useGoTo()
  const remove = useChange(DeleteRoleDocument, "Role deleted")
  const list = `${basePath}/settings/roles`
  return (
    <>
      {canEverywhere("role.edit") && (
        <Button asChild>
          <Link href={`${list}/${role.id}/edit`}>
            <PencilIcon /> Edit
          </Link>
        </Button>
      )}
      {canEverywhere("role.add") && (
        <Button variant="outline" asChild>
          <Link href={`${list}/new?copy=${role.id}`}>
            <CopyIcon /> Copy
          </Link>
        </Button>
      )}
      {canEverywhere(rightFor("role", "delete")!) && (
        <ConfirmButton
          size="default"
          label="Delete"
          title={`Delete ${role.name}?`}
          description="This works only for a role that was never given to anyone. Otherwise switch it off."
          confirmLabel="Delete role"
          disabled={remove.isPending}
          onConfirm={() =>
            remove.mutate(
              { at: settings.at, id: role.id },
              { onSuccess: () => goTo(list) }
            )
          }
        />
      )}
    </>
  )
}

function People({ id }: { id: string }) {
  const { at } = useWorkspace().settings
  const people = useApi(RolePeopleDocument, { at, id })
  if (people.isPending) return <Skeleton className="h-40" />
  if (people.isError)
    return <LoadError error={people.error} onRetry={() => people.refetch()} />
  const rows = people.data.rolePeople
  if (rows.length === 0)
    return <ListEmpty title="Nobody has this role" hint="Give it to people under Team." />
  return (
    <DividedList>
      {rows.map((person) => (
        <Item key={person.id} className="px-1 py-3">
          <ItemContent>
            <ItemTitle>{person.name}</ItemTitle>
            <ItemDescription>{person.email}</ItemDescription>
          </ItemContent>
          <ItemContent className="text-right">
            <ItemTitle className="ml-auto">{person.branch ?? "All branches"}</ItemTitle>
            <ItemDescription>
              since {formatMoment(person.since).split(",")[0]}
            </ItemDescription>
          </ItemContent>
        </Item>
      ))}
    </DividedList>
  )
}
