"use client"

import Link from "next/link"
import { DataTable, type ListColumn } from "@/components/common/data-table/data-table"
import { useRemoteList } from "@/components/common/data-table/use-remote-list"
import { ListEmpty } from "@/components/common/list-empty"
import { ListToolbar } from "@/components/common/list-toolbar"
import { LoadError } from "@/components/common/load-error"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  BankMatchesDocument,
  UndoBankMatchDocument,
  type BankMatchesQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate } from "@/shared/dates"
import { formatMoney, sum } from "@/shared/money"

type Row = BankMatchesQuery["bankMatches"]["rows"][number]

/** Two parts that cancel each other moved nothing. */
const amountOf = (row: Row) => sum(row.entries.map((entry) => entry.amount))
const bankText = (row: Row) =>
  row.lines.map((line) => line.description).join("; ") || "Never reached the bank"

export function BankMatches({ accountId }: { accountId: string }) {
  const { settings, basePath, canEverywhere } = useWorkspace()
  const { at } = settings
  const list = useRemoteList<"date">({ id: "date", desc: true })
  const matches = useApi(
    BankMatchesDocument,
    { at, accountId, ...list.variables },
    { keepPrevious: true }
  )
  const undo = useChange(UndoBankMatchDocument, "Taken apart. Both sides are open again.")
  if (matches.isError)
    return <LoadError error={matches.error} onRetry={() => matches.refetch()} />
  const page = matches.data?.bankMatches

  const takeApart = (row: Row) => (
    <Button
      variant="ghost"
      size="sm"
      disabled={undo.isPending}
      onClick={() => undo.mutate({ at, id: row.id })}
      aria-label={`Take apart ${bankText(row)}`}
    >
      Take apart
    </Button>
  )
  const canMatch = canEverywhere("bank.edit")
  const columns: ListColumn<Row>[] = [
    {
      id: "bank",
      label: "At the bank",
      header: "At the bank",
      accessorFn: bankText,
      enableSorting: false,
      enableHiding: false,
      cell: ({ row }) => (
        <span className="line-clamp-2 max-w-sm break-words">
          {bankText(row.original)}
        </span>
      ),
    },
    {
      id: "books",
      label: "In our books",
      header: "In our books",
      accessorFn: (row) => row.entries.map((entry) => entry.memo).join("; "),
      enableSorting: false,
      cell: ({ row }) => (
        <span className="flex max-w-sm flex-col whitespace-normal">
          {row.original.entries.map((entry) =>
            entry.link ? (
              <Link
                key={entry.id}
                href={`${basePath}${entry.link}`}
                className="font-medium underline-offset-4 hover:underline"
              >
                {entry.memo}
              </Link>
            ) : (
              <span key={entry.id}>{entry.memo}</span>
            )
          )}
        </span>
      ),
    },
    {
      id: "date",
      label: "Date",
      type: "date",
      header: "Date",
      accessorFn: (row) => row.completeOn,
      cell: ({ row }) => formatDate(row.original.completeOn),
    },
    {
      id: "by",
      label: "Matched by",
      header: "Matched by",
      accessorFn: (row) => row.matchedBy,
      enableSorting: false,
    },
    {
      id: "amount",
      label: "Amount",
      type: "money",
      header: "Amount",
      align: "right",
      accessorFn: amountOf,
      enableSorting: false,
      cell: ({ row }) => formatMoney(amountOf(row.original)),
    },
    ...(canMatch
      ? [
          {
            id: "undo",
            label: "Take apart",
            header: () => <span className="sr-only">Take apart</span>,
            align: "right",
            accessorFn: () => "",
            enableSorting: false,
            enableHiding: false,
            cell: ({ row }) => takeApart(row.original),
          } satisfies ListColumn<Row>,
        ]
      : []),
  ]

  return (
    <DataTable
      rows={page?.rows ?? []}
      columns={columns}
      remote={{
        list,
        total: page?.total ?? 0,
        nextCursor: page?.nextCursor ?? null,
        loading: matches.isPending,
      }}
      toolbar={
        <ListToolbar
          search={list.search}
          onSearch={list.setSearch}
          searchLabel="Search matches"
          placeholder="Words or number"
        />
      }
      empty={
        <ListEmpty
          title="No matches here"
          hint="What you match under To match is listed here, and can be taken apart again."
        />
      }
      renderCompact={(row) => (
        <Item className="rounded-none border-0 px-0 py-3">
          <ItemContent className="min-w-0">
            <ItemTitle className="line-clamp-2">{bankText(row)}</ItemTitle>
            <ItemDescription className="line-clamp-2">
              {formatDate(row.completeOn)},{" "}
              {row.entries.map((entry) => entry.memo).join("; ")}
            </ItemDescription>
          </ItemContent>
          <ItemActions className="flex-col items-end">
            <span className="text-sm font-medium">{formatMoney(amountOf(row))}</span>
            {canMatch && takeApart(row)}
          </ItemActions>
        </Item>
      )}
    />
  )
}
