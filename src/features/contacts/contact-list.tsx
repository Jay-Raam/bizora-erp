"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { PlusIcon } from "lucide-react"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { ListEmpty } from "@/components/common/list-empty"
import { ListToolbar } from "@/components/common/list-toolbar"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Button } from "@/components/ui/button"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { CONTACT_PAGE } from "@/features/trade/kinds"
import { useBranchNote } from "@/features/workspace/branch-note"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ContactsDocument, type ContactsQuery } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useTabState } from "@/lib/use-tab-state"
import { useApi } from "@/lib/use-api"
import { stateName } from "@/shared/india"
import { formatMoney } from "@/shared/money"
import { PARTY, type Side } from "@/shared/trade/document-kinds"
import { ContactSheet } from "./contact-sheet"

type Row = ContactsQuery["contacts"]["rows"][number]

const VIEWS = [
  { value: "open" as const, label: "In use" },
  { value: "closed" as const, label: "Closed" },
]

export function ContactList({ side }: { side: Side }) {
  const { at, can, basePath, branch } = useWorkspace()
  const branchNote = useBranchNote()
  const router = useRouter()
  const words = PARTY[side]
  const [adding, setAdding] = useState(false)
  const [view, setView] = useTabState<"open" | "closed">("view", "open")
  const list = useRemoteList<"name" | "owed">({ id: "name", desc: false })
  const rights = CONTACT_PAGE[side]
  const allowed = can(`${rights}.view`)
  const contacts = useApi(
    ContactsDocument,
    { at, side, closed: view === "closed", ...list.variables },
    { enabled: allowed, keepPrevious: true }
  )
  if (!allowed) return <NoAccess what={words.many.toLowerCase()} />
  const page = contacts.data?.contacts
  const href = (row: Row) => `${basePath}${words.path}/${row.id}`

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={words.many}
        description={branch ? `For the ${branch.name} branch` : "For all your branches"}
      >
        {can(`${rights}.add`) && (
          <Button onClick={() => setAdding(true)}>
            <PlusIcon /> Add {words.one.toLowerCase()}
          </Button>
        )}
      </PageHeader>
      {contacts.isError ? (
        <LoadError error={contacts.error} onRetry={() => contacts.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={columns(side, href)}
          onOpen={(row) => router.push(href(row))}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: contacts.isPending,
            file: {
              name: words.many,
              load: async (page) =>
                (
                  await callApi(ContactsDocument, {
                    at,
                    side,
                    closed: view === "closed",
                    ...list.variables,
                    ...page,
                  })
                ).contacts,
            },
          }}
          toolbar={
            <ListToolbar
              views={VIEWS}
              view={view}
              onView={(next) => {
                setView(next)
                list.goToStart()
              }}
              search={list.search}
              onSearch={list.setSearch}
              searchLabel={`Search ${words.many.toLowerCase()}`}
              placeholder="Name, GSTIN or phone"
            />
          }
          empty={
            <ListEmpty
              title={`No ${words.many.toLowerCase()} here`}
              hint={`Add a ${words.one.toLowerCase()} here. ${branchNote}`}
            />
          }
          renderCompact={(row) => (
            <Item asChild className="flex-nowrap rounded-none border-0 px-0 py-3">
              <Link href={href(row)}>
                <ItemContent className="min-w-0">
                  <ItemTitle>{row.name}</ItemTitle>
                  <ItemDescription>{stateName(row.stateCode)}</ItemDescription>
                </ItemContent>
                <ItemContent className="items-end">
                  <ItemTitle>{formatMoney(row.owed)}</ItemTitle>
                </ItemContent>
              </Link>
            </Item>
          )}
        />
      )}
      {adding && (
        <ContactSheet side={side} contact={null} onClose={() => setAdding(false)} />
      )}
    </div>
  )
}

function columns(side: Side, href: (row: Row) => string): ListColumn<Row>[] {
  return [
    {
      id: "name",
      label: "Name",
      header: "Name",
      accessorFn: (row) => row.name,
      enableHiding: false,
      cell: ({ row }) => (
        <Link
          href={href(row.original)}
          className="font-medium underline-offset-4 hover:underline"
          onClick={(event) => event.stopPropagation()}
        >
          {row.original.name}
        </Link>
      ),
    },
    {
      id: "gstin",
      label: "GSTIN",
      header: "GSTIN",
      accessorFn: (row) => row.gstin ?? "",
      enableSorting: false,
      cell: ({ row }) =>
        row.original.gstin ?? (
          <span className="text-muted-foreground">Not registered</span>
        ),
    },
    {
      id: "state",
      label: "State",
      header: "State",
      accessorFn: (row) => stateName(row.stateCode),
      enableSorting: false,
    },
    {
      id: "phone",
      label: "Phone",
      header: "Phone",
      accessorFn: (row) => row.phone,
      enableSorting: false,
    },
    {
      id: "owed",
      label: side === "sales" ? "Owes us" : "We owe",
      type: "money",
      header: side === "sales" ? "Owes us" : "We owe",
      align: "right",
      accessorFn: (row) => row.owed,
      cell: ({ row }) => formatMoney(row.original.owed),
    },
  ]
}
