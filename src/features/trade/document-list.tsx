"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { PlusIcon } from "lucide-react"
import { parseAsStringLiteral, useQueryState } from "nuqs"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { ListEmpty } from "@/components/common/list-empty"
import { ListToolbar } from "@/components/common/list-toolbar"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Button } from "@/components/ui/button"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { DocumentsDocument, type DocumentsQuery } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { formatDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import {
  DOCUMENT_KINDS,
  isNote,
  PARTY,
  type DocumentKind,
  movesGoods,
} from "@/shared/trade/document-kinds"
import { documentStateText, DocumentStatusBadge, DueDate } from "./document-status"

type Row = DocumentsQuery["documents"]["rows"][number]
type SortField = "date" | "dueDate" | "contact" | "total" | "number"

const VIEWS = ["all", "overdue", "open", "approval", "draft", "paid", "closed"] as const
type View = (typeof VIEWS)[number]

/** Which views make sense depends on whether money is owed on this kind of document. */
function viewsOf(kind: DocumentKind): { value: View; label: string }[] {
  const { posts } = DOCUMENT_KINDS[kind]
  const waiting = [
    { value: "approval" as const, label: "In approval" },
    { value: "draft" as const, label: "Drafts" },
  ]
  if (isNote(kind))
    return [
      { value: "all", label: "All" },
      { value: "open", label: "Not used yet" },
      ...waiting,
    ]
  if (!posts)
    return [
      { value: "all", label: "All" },
      { value: "open", label: "Open" },
      // These never wait for an approval.
      ...waiting.slice(
        kind === "quote" || kind === "salesOrder" || movesGoods(kind) ? 1 : 0
      ),
      { value: "closed", label: "Done" },
    ]
  return [
    { value: "all", label: "All" },
    { value: "overdue", label: "Overdue" },
    { value: "open", label: "Unpaid" },
    ...waiting,
    { value: "paid", label: "Paid" },
  ]
}

export function DocumentList({ kind }: { kind: DocumentKind }) {
  const { basePath, can } = useWorkspace()
  const { side, label, plural, path } = DOCUMENT_KINDS[kind]
  const [view, setView] = useQueryState(
    "view",
    parseAsStringLiteral(VIEWS).withDefault("all")
  )
  if (!can(`${kind}.view`)) return <NoAccess what={plural.toLowerCase()} />

  return (
    <DocumentTable
      key={`${kind} ${view}`}
      kind={kind}
      view={view}
      onView={(next) => void setView(next)}
      header={(open) => (
        <PageHeader
          title={plural}
          description={
            isNote(kind)
              ? `Made from ${side === "sales" ? "an invoice" : "a bill"}. Open it there and choose to take something back.`
              : DOCUMENT_KINDS[kind].posts && open !== undefined
                ? `${formatMoney(open)} still to ${side === "sales" ? "receive" : "pay"} on this list`
                : undefined
          }
        >
          {can(`${kind}.add`) && !isNote(kind) && (
            <Button asChild>
              <Link href={`${basePath}${path}/new`}>
                <PlusIcon /> New {label.toLowerCase()}
              </Link>
            </Button>
          )}
        </PageHeader>
      )}
    />
  )
}

/** Also used on a customer's or vendor's page, for only their documents. */
export function DocumentTable({
  kind,
  view = "all",
  onView,
  contactId,
  header,
}: {
  kind: DocumentKind
  view?: View
  onView?: (view: View) => void
  contactId?: string
  header?: (open: number | undefined) => React.ReactNode
}) {
  const { at, basePath, branch } = useWorkspace()
  const router = useRouter()
  const { plural, path } = DOCUMENT_KINDS[kind]
  const list = useRemoteList<SortField>({ id: "date", desc: true })
  const documents = useApi(
    DocumentsDocument,
    { at, kind, view, contactId, ...list.variables },
    { keepPrevious: true }
  )
  const page = documents.data?.documents
  const href = (row: Row) => `${basePath}${path}/${row.id}`

  return (
    <div className="flex flex-col gap-5">
      {header?.(page?.open)}
      {documents.isError ? (
        <LoadError error={documents.error} onRetry={() => documents.refetch()} />
      ) : (
        <DataTable
          rows={page?.rows ?? []}
          columns={columns(kind, href, { branch: !branch, contact: !contactId })}
          onOpen={(row) => router.push(href(row))}
          remote={{
            list,
            total: page?.total ?? 0,
            nextCursor: page?.nextCursor ?? null,
            loading: documents.isPending,
            file: {
              name: plural,
              load: async (page) =>
                (
                  await callApi(DocumentsDocument, {
                    at,
                    kind,
                    view,
                    contactId,
                    ...list.variables,
                    ...page,
                  })
                ).documents,
            },
          }}
          toolbar={
            <ListToolbar
              views={onView && viewsOf(kind)}
              view={view}
              onView={onView}
              search={list.search}
              onSearch={list.setSearch}
              searchLabel={`Search ${plural.toLowerCase()}`}
              placeholder="Name or number"
            />
          }
          empty={
            <ListEmpty
              title={`No ${plural.toLowerCase()} here`}
              hint={
                list.search || view !== "all"
                  ? "Try another search or view."
                  : "They appear here as soon as the first one is written."
              }
            />
          }
          renderCompact={(row) => (
            <Item asChild className="flex-nowrap rounded-none border-0 px-0 py-3">
              <Link href={href(row)}>
                <ItemContent className="min-w-0">
                  <ItemTitle>{row.contact}</ItemTitle>
                  <ItemDescription className="line-clamp-1">
                    {row.number ?? "No number yet"}, {formatDate(row.date)}
                  </ItemDescription>
                </ItemContent>
                <ItemContent className="items-end gap-1.5">
                  <ItemTitle>{formatMoney(row.total)}</ItemTitle>
                  <DocumentStatusBadge document={row} />
                </ItemContent>
              </Link>
            </Item>
          )}
        />
      )}
    </div>
  )
}

/** Nothing is owed on a draft or on something that was cancelled. */
const openAmount = ({ status, total, settled }: Row) =>
  status === "open" ? total - settled : 0

function columns(
  kind: DocumentKind,
  href: (row: Row) => string,
  shows: { branch: boolean; contact: boolean }
): ListColumn<Row>[] {
  const { side, posts } = DOCUMENT_KINDS[kind]
  const only = (show: boolean, column: ListColumn<Row>) => (show ? [column] : [])
  const muted = (text: string) => <span className="text-muted-foreground">{text}</span>
  const link = (row: Row, text: string) => (
    <Link
      href={href(row)}
      className="font-medium underline-offset-4 hover:underline"
      onClick={(event) => event.stopPropagation()}
    >
      {text}
    </Link>
  )
  return [
    ...only(shows.contact, {
      id: "contact",
      label: PARTY[side].one,
      header: PARTY[side].one,
      accessorFn: (row) => row.contact,
      enableHiding: false,
      cell: ({ row }) => link(row.original, row.original.contact),
    }),
    {
      id: "number",
      label: "Number",
      header: "Number",
      accessorFn: (row) => row.number ?? "",
      enableHiding: shows.contact,
      cell: ({ row }) =>
        shows.contact
          ? (row.original.number ?? muted("None yet"))
          : link(row.original, row.original.number ?? "No number yet"),
    },
    ...only(kind === "bill", {
      id: "reference",
      label: "Vendor's number",
      type: "date",
      header: "Their number",
      accessorFn: (row) => row.reference,
      enableSorting: false,
    }),
    ...only(shows.branch, {
      id: "branch",
      label: "Branch",
      header: "Branch",
      accessorFn: (row) => row.branch,
      enableSorting: false,
    }),
    {
      id: "date",
      label: "Date",
      header: "Date",
      accessorFn: (row) => row.date,
      cell: ({ row }) => formatDate(row.original.date),
    },
    ...only(!isNote(kind), {
      id: "dueDate",
      label: posts ? "Due date" : "Good until",
      type: "date",
      header: posts ? "Due" : "Until",
      accessorFn: (row) => row.dueDate,
      cell: ({ row }) => <DueDate document={row.original} />,
    }),
    {
      id: "status",
      label: "Status",
      words: (row) => documentStateText(row),
      header: "Status",
      accessorFn: (row) => row.status,
      enableSorting: false,
      cell: ({ row }) => <DocumentStatusBadge document={row.original} />,
    },
    {
      id: "total",
      label: "Total",
      type: "money",
      header: "Total",
      align: "right",
      accessorFn: (row) => row.total,
      cell: ({ row }) => formatMoney(row.original.total),
    },
    ...only(posts, {
      id: "open",
      label: "Still open",
      type: "money",
      header: "Still open",
      align: "right",
      accessorFn: openAmount,
      enableSorting: false,
      cell: ({ row }) => {
        const open = openAmount(row.original)
        return open === 0 ? (
          muted("Nil")
        ) : (
          <span className="font-medium">{formatMoney(open)}</span>
        )
      },
    }),
  ]
}
