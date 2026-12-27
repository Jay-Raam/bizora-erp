"use client"

import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DividedList } from "@/components/common/divided-list"
import { ListEmpty } from "@/components/common/list-empty"
import { LoadError } from "@/components/common/load-error"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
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
  BankStatementsDocument,
  RemoveBankStatementDocument,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange, useRefresh } from "@/lib/use-change"
import { formatDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { formatMoment } from "@/shared/moments"
import { loadStatement } from "./load-statement"

type Account = { id: string; name: string }

export function LoadDialog({
  account,
  onClose,
}: {
  account: Account
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const load = useMutation({
    mutationFn: (file: File) => loadStatement(at, account.id, file),
    onSuccess: async (added) => {
      toast.success(
        added === 0
          ? "All of these lines were here already"
          : `${added} ${added === 1 ? "line" : "lines"} added`
      )
      onClose()
      await refresh()
    },
    // The parts that arrived before a problem stay, and the same file can be loaded again.
    onError: () => refresh(),
  })
  return (
    <Dialog open onOpenChange={(open) => !open && !load.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Load a statement of {account.name}</DialogTitle>
          <DialogDescription>
            Download it from your bank&apos;s website as CSV. If the bank gives an Excel
            file, open it and save it as CSV. The file may overlap one you loaded before.
          </DialogDescription>
        </DialogHeader>
        <Field data-invalid={load.isError}>
          <FieldLabel htmlFor="statement">Statement file (CSV)</FieldLabel>
          <Input
            id="statement"
            type="file"
            accept=".csv,.txt,.tsv,.xls,text/csv,text/plain"
            disabled={load.isPending}
            onChange={(event) => {
              const [file] = event.target.files ?? []
              if (file) load.mutate(file)
              // So that the same file can be chosen again after it was put right.
              event.target.value = ""
            }}
          />
          <FieldDescription>
            {load.isPending
              ? "Reading the file"
              : "It needs the columns Date, Withdrawal, Deposit and Balance."}
          </FieldDescription>
          {/* Written for people, both by the reader of the file and by the API. */}
          {load.isError && <FieldError>{load.error.message}</FieldError>}
        </Field>
      </DialogContent>
    </Dialog>
  )
}

export function StatementsDialog({
  account,
  onClose,
}: {
  account: Account
  onClose: () => void
}) {
  const { settings, canEverywhere } = useWorkspace()
  const { at } = settings
  const statements = useApi(BankStatementsDocument, { at, accountId: account.id })
  const remove = useChange(RemoveBankStatementDocument, "Statement removed")
  const rows = statements.data?.bankStatements

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Statements of {account.name}</DialogTitle>
          <DialogDescription>
            A file loaded by mistake can be removed while none of its lines are matched.
          </DialogDescription>
        </DialogHeader>
        {statements.isPending && <Skeleton className="h-40" />}
        {statements.isError && (
          <LoadError error={statements.error} onRetry={() => statements.refetch()} />
        )}
        {rows?.length === 0 && (
          <ListEmpty
            title="No statements yet"
            hint="Load the first one from your bank."
          />
        )}
        {rows && rows.length > 0 && (
          <DividedList>
            {rows.map((row) => (
              <Item key={row.id} className="px-1 py-3">
                <ItemContent className="min-w-0">
                  <ItemTitle className="break-all">{row.fileName}</ItemTitle>
                  <ItemDescription className="line-clamp-none">
                    {formatDate(row.from)} to {formatDate(row.to)}, ends with{" "}
                    {formatMoney(row.closing)}. {row.matched} of {row.lines} lines
                    matched. Loaded by {row.loadedBy}, {formatMoment(row.loadedAt)}.
                  </ItemDescription>
                </ItemContent>
                {canEverywhere("bank.delete") && row.matched === 0 && (
                  <ItemActions>
                    <ConfirmButton
                      label="Remove"
                      disabled={remove.isPending}
                      title={`Remove ${row.fileName}?`}
                      description="Its lines leave this page. You can load the file again."
                      confirmLabel="Remove"
                      onConfirm={() => remove.mutate({ at, id: row.id })}
                    />
                  </ItemActions>
                )}
              </Item>
            ))}
          </DividedList>
        )}
      </DialogContent>
    </Dialog>
  )
}
