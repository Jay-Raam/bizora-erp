"use client"

import { useState } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { SearchIcon, UserPlusIcon } from "lucide-react"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Empty, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { TeamDocument, type TeamQuery } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { formatMoment } from "@/shared/moments"
import { InviteDialog } from "./invite-dialog"
import { OpenInvites } from "./open-invites"
import { PersonSheet } from "./person-sheet"

export type Person = TeamQuery["team"]["rows"][number]

const describeRole = ({ role, branch }: Person["roles"][number]) =>
  `${role}, ${branch ?? "all branches"}`

const COLUMNS: ListColumn<Person>[] = [
  {
    id: "name",
    label: "Name",
    header: "Name",
    accessorFn: (person) => person.name,
    enableHiding: false,
  },
  { id: "email", label: "Email", header: "Email", accessorFn: (person) => person.email },
  {
    id: "roles",
    label: "Roles",
    header: "Roles",
    accessorFn: (person) => person.roles.length,
    enableSorting: false,
    cell: ({ row }) => <RoleBadges person={row.original} />,
  },
  {
    id: "joined",
    label: "Joined",
    header: "Joined",
    accessorFn: (person) => person.joinedAt,
    enableSorting: false,
    cell: ({ row }) => formatMoment(row.original.joinedAt).split(",")[0],
  },
]

export function TeamSettings() {
  const { at, can } = useWorkspace().settings
  const [inviting, setInviting] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const list = useRemoteList<"name" | "email">({ id: "name", desc: false })
  const allowed = can("team.view")
  const team = useQuery({
    queryKey: ["team", at, list.variables],
    queryFn: () => callApi(TeamDocument, { at, ...list.variables }),
    placeholderData: keepPreviousData,
    enabled: allowed,
  })
  if (!allowed) return <NoAccess what="the team" />

  const people = team.data?.team.rows ?? []
  const person = people.find((entry) => entry.id === openId)

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Team" description="Who can work here, and what they can do">
        {can("team.add") && (
          <Button onClick={() => setInviting(true)}>
            <UserPlusIcon /> Invite person
          </Button>
        )}
      </PageHeader>
      {can("team.add") && <OpenInvites />}
      {team.isError ? (
        <LoadError error={team.error} onRetry={() => team.refetch()} />
      ) : (
        <DataTable
          rows={people}
          columns={COLUMNS}
          onOpen={(row) => setOpenId(row.id)}
          remote={{
            list,
            total: team.data?.team.total ?? 0,
            nextCursor: team.data?.team.nextCursor ?? null,
            loading: team.isPending,
          }}
          toolbar={
            <InputGroup className="w-full md:mr-auto md:w-72">
              <InputGroupInput
                type="search"
                aria-label="Search the team"
                placeholder="Name or email"
                value={list.search}
                onChange={(event) => list.setSearch(event.target.value)}
              />
              <InputGroupAddon>
                <SearchIcon />
              </InputGroupAddon>
            </InputGroup>
          }
          empty={
            <Empty className="border">
              <EmptyHeader>
                <EmptyTitle>Nobody matches this search</EmptyTitle>
              </EmptyHeader>
            </Empty>
          }
          renderCompact={(row) => (
            <Item asChild className="rounded-none border-0 px-0 py-3 text-left">
              <Button
                variant="ghost"
                className="h-auto whitespace-normal"
                onClick={() => setOpenId(row.id)}
              >
                <ItemContent className="min-w-0">
                  <ItemTitle>{row.name}</ItemTitle>
                  <ItemDescription className="line-clamp-1">{row.email}</ItemDescription>
                  <RoleBadges person={row} />
                </ItemContent>
              </Button>
            </Item>
          )}
        />
      )}
      {inviting && <InviteDialog onClose={() => setInviting(false)} />}
      {person && <PersonSheet person={person} onClose={() => setOpenId(null)} />}
    </div>
  )
}

function RoleBadges({ person }: { person: Person }) {
  if (person.isOwner) return <Badge>Owner</Badge>
  if (person.roles.length === 0)
    return <span className="text-muted-foreground">No role</span>
  return (
    <span className="flex flex-wrap gap-1">
      {person.roles.map((held) => (
        <Badge key={held.id} variant="secondary">
          {describeRole(held)}
        </Badge>
      ))}
    </span>
  )
}
