"use client"

import { useState } from "react"
import Link from "next/link"
import { PlusIcon } from "lucide-react"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DividedList } from "@/components/common/divided-list"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AccountsDocument,
  SetAccountClosedDocument,
  type AccountsQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import {
  ACCOUNT_TYPE_LABELS,
  ACCOUNT_TYPE_NAMES,
  growsWithDebit,
} from "@/shared/accounting/account.schema"
import { todayInIndia } from "@/shared/dates"
import { formatMoney, sum } from "@/shared/money"
import { AccountDialog } from "./account-dialog"

export type AccountRow = AccountsQuery["accounts"][number]

/** Shown as a positive number on the side where the account normally grows. */
const naturalBalance = (account: AccountRow) =>
  growsWithDebit(account.type) ? account.net : -account.net

export function AccountsScreen() {
  const { at, branch, can } = useWorkspace()
  const allowed = can("account.view")
  const accounts = useApi(
    AccountsDocument,
    { at, on: todayInIndia() },
    { enabled: allowed }
  )
  const [editing, setEditing] = useState<AccountRow | "new" | null>(null)
  const mayEdit = can("account.edit")
  if (!allowed) return <NoAccess what="accounting" />

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <PageHeader
        title="Chart of accounts"
        description={`Balances today, ${branch ? `in ${branch.name}` : "in all your branches"}`}
      >
        {can("account.add") && (
          <Button onClick={() => setEditing("new")}>
            <PlusIcon /> Add account
          </Button>
        )}
      </PageHeader>
      {accounts.isPending && <Skeleton className="h-96" />}
      {accounts.isError && (
        <LoadError error={accounts.error} onRetry={() => accounts.refetch()} />
      )}
      {accounts.data &&
        ACCOUNT_TYPE_NAMES.map((type) => {
          const own = accounts.data.accounts.filter((account) => account.type === type)
          return (
            <section key={type}>
              <div className="mb-2 flex items-baseline justify-between gap-4 px-1">
                <h2 className="text-lg font-semibold tracking-tight">
                  {ACCOUNT_TYPE_LABELS[type]}
                </h2>
                <p className="font-semibold">
                  {formatMoney(sum(own.map(naturalBalance)))}
                </p>
              </div>
              <DividedList>
                {own.map((account) => (
                  <AccountItem
                    key={account.id}
                    account={account}
                    onEdit={mayEdit ? () => setEditing(account) : undefined}
                  />
                ))}
              </DividedList>
            </section>
          )
        })}
      {editing && (
        <AccountDialog
          account={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  )
}

function AccountItem({ account, onEdit }: { account: AccountRow; onEdit?: () => void }) {
  const { basePath } = useWorkspace()
  const balance = naturalBalance(account)
  return (
    <Item className="flex-nowrap px-1 py-2.5">
      <ItemContent className="min-w-0">
        <ItemTitle>
          <span className="font-normal text-muted-foreground">{account.code}</span>
          <Link
            href={`${basePath}/accounting/accounts/${account.id}`}
            className="underline-offset-4 hover:underline"
          >
            {account.name}
          </Link>
          {account.closed && <Badge variant="outline">Closed</Badge>}
        </ItemTitle>
        {account.description && (
          <ItemDescription className="line-clamp-1">
            {account.description}
          </ItemDescription>
        )}
      </ItemContent>
      <span
        className={
          balance === 0 ? "text-sm text-muted-foreground" : "text-sm font-medium"
        }
      >
        {balance === 0 ? "Nil" : formatMoney(balance)}
      </span>
      {onEdit && (
        <ItemActions className="hidden w-32 justify-end sm:flex">
          <Button variant="ghost" size="sm" onClick={onEdit}>
            Edit
          </Button>
          {!account.usedByApp && <CloseAccountButton account={account} />}
        </ItemActions>
      )}
    </Item>
  )
}

function CloseAccountButton({ account }: { account: AccountRow }) {
  const { at } = useWorkspace().settings
  const change = useChange(
    SetAccountClosedDocument,
    account.closed ? "Account reopened" : "Account closed"
  )
  const setClosed = (closed: boolean) => change.mutate({ at, id: account.id, closed })
  if (account.closed) {
    return (
      <Button
        variant="ghost"
        size="sm"
        disabled={change.isPending}
        onClick={() => setClosed(false)}
      >
        Reopen
      </Button>
    )
  }
  return (
    <ConfirmButton
      label="Close"
      title={`Close ${account.name}?`}
      description="Past entries stay. Nothing new can be posted to it until it is opened again."
      confirmLabel="Close account"
      disabled={change.isPending}
      onConfirm={() => setClosed(true)}
    />
  )
}
