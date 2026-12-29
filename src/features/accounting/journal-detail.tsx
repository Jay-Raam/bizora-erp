"use client"

import { useState } from "react"
import Link from "next/link"
import { useMutation } from "@tanstack/react-query"
import { ArrowLeftIcon } from "lucide-react"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  ApprovalAhead,
  RecordApproval,
  useApprovalPreview,
} from "@/features/approvals/record-approval"
import { RecordHistory } from "@/features/history/record-history"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  DiscardJournalDocument,
  JournalDocument,
  ReverseJournalDocument,
  SubmitJournalDocument,
  WithdrawJournalDocument,
  type JournalQuery,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useChange, useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { formatDate, todayInIndia } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { JournalStatusBadge } from "./journal-status"

type Journal = JournalQuery["journal"]

export function JournalDetail({ journalId }: { journalId: string }) {
  const { settings, basePath } = useWorkspace()
  const allowed = settings.can("journal.view")
  const query = useApi(
    JournalDocument,
    { at: settings.at, id: journalId },
    { enabled: allowed }
  )
  if (!allowed) return <NoAccess what="accounting" />
  if (query.isPending) return <Skeleton className="h-96 max-w-4xl" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const { journal } = query.data

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <div>
        <Button
          variant="ghost"
          size="sm"
          asChild
          className="mb-3 -ml-2.5 text-muted-foreground"
        >
          <Link href={`${basePath}/accounting/journals`}>
            <ArrowLeftIcon /> Journals
          </Link>
        </Button>
        <PageHeader
          title={journal.memo}
          description={`${journal.number ?? "No number yet"}, ${formatDate(journal.date)}, ${journal.branch}`}
        >
          <JournalStatusBadge status={journal.status} />
        </PageHeader>
        <p className="mt-1 text-sm text-muted-foreground">
          Written by {journal.createdBy}
        </p>
      </div>
      <Links journal={journal} />
      <Lines journal={journal} />
      <Actions journal={journal} />
      <RecordApproval kind="journal" id={journal.id} />
      <RecordHistory entityType="journal" entityId={journal.id} />
    </div>
  )
}

function Links({ journal }: { journal: Journal }) {
  const { basePath } = useWorkspace()
  const link = journal.reverses ?? journal.reversedBy
  if (!link) return null
  return (
    <p className="rounded-lg bg-muted px-4 py-3 text-sm">
      {journal.reverses ? "This cancels " : "This was cancelled by "}
      <Link
        href={`${basePath}/accounting/journals/${link.journalId}`}
        className="font-medium underline underline-offset-4"
      >
        {link.number}
      </Link>
      .
    </p>
  )
}

function Lines({ journal }: { journal: Journal }) {
  const { basePath } = useWorkspace()
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Account</TableHead>
          <TableHead className="text-right">Debit</TableHead>
          <TableHead className="text-right">Credit</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {journal.lines.map((line, index) => (
          <TableRow key={index}>
            <TableCell className="whitespace-normal">
              <Link
                href={`${basePath}/accounting/accounts/${line.accountId}`}
                className="underline-offset-4 hover:underline"
              >
                {line.account}
              </Link>
              {line.note && (
                <span className="block text-muted-foreground">{line.note}</span>
              )}
            </TableCell>
            <TableCell className="text-right">
              {line.debit > 0 && formatMoney(line.debit)}
            </TableCell>
            <TableCell className="text-right">
              {line.credit > 0 && formatMoney(line.credit)}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
      <TableFooter className="bg-transparent">
        <TableRow className="hover:bg-transparent">
          <TableCell>Total</TableCell>
          {(["debit", "credit"] as const).map((side) => (
            <TableCell key={side} className="text-right">
              {formatMoney(journal.lines.reduce((total, line) => total + line[side], 0))}
            </TableCell>
          ))}
        </TableRow>
      </TableFooter>
    </Table>
  )
}

function Actions({ journal }: { journal: Journal }) {
  const { settings, basePath, branches } = useWorkspace()
  const { at } = settings
  const refresh = useRefresh()
  const [reversing, setReversing] = useState(false)
  const withdraw = useChange(WithdrawJournalDocument, "Journal is a draft again")
  const discard = useChange(DiscardJournalDocument, "Journal discarded")
  const send = useMutation({
    mutationFn: () => callApi(SubmitJournalDocument, { at, id: journal.id }),
    onSuccess: async ({ submitJournal: status }) => {
      toast.success(status === "posted" ? "Journal posted" : "Journal sent for approval")
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  const levels = useApprovalPreview(
    {
      kind: "journal",
      branchId: journal.branchId,
      amount: journal.lines.reduce((sum, line) => sum + line.debit, 0),
    },
    journal.status === "draft"
  )
  const branch = branches.find((entry) => entry.id === journal.branchId)
  if (!branch) return null
  const mayAdd = settings.can("journal.add", branch.slug)
  const mayDelete = settings.can("journal.delete", branch.slug)

  if (journal.status === "draft") {
    return (
      <div className="flex flex-wrap gap-2">
        {mayAdd && (
          <SubmitButton
            type="button"
            size="default"
            pending={send.isPending}
            onClick={() => send.mutate()}
          >
            {levels.length > 0 ? "Send for approval" : "Send journal"}
          </SubmitButton>
        )}
        {settings.can("journal.edit", branch.slug) && (
          <Button variant="outline" asChild>
            <Link href={`${basePath}/accounting/journals/${journal.id}/edit`}>Edit</Link>
          </Button>
        )}
        {mayDelete && (
          <ConfirmButton
            size="default"
            label="Discard"
            title="Discard this journal?"
            description="It stays in history, but can no longer be used."
            confirmLabel="Discard journal"
            onConfirm={() => discard.mutate({ at, id: journal.id })}
          />
        )}
        <div className="mt-6 w-full empty:hidden">
          <ApprovalAhead levels={levels} />
        </div>
      </div>
    )
  }
  if (journal.status === "approval") {
    if (!mayAdd) return null
    return (
      <Button
        variant="outline"
        className="self-start"
        disabled={withdraw.isPending}
        onClick={() => withdraw.mutate({ at, id: journal.id })}
      >
        Take back to change it
      </Button>
    )
  }
  if (journal.status !== "posted" || journal.reversedBy || !mayDelete) return null
  return (
    <>
      <Button variant="outline" className="self-start" onClick={() => setReversing(true)}>
        Reverse journal
      </Button>
      {reversing && (
        <ReverseDialog journal={journal} onClose={() => setReversing(false)} />
      )}
    </>
  )
}

function ReverseDialog({ journal, onClose }: { journal: Journal; onClose: () => void }) {
  const { settings, basePath } = useWorkspace()
  const { goTo, isLeaving } = useGoTo()
  const [date, setDate] = useState(todayInIndia())
  const reverse = useMutation({
    mutationFn: () =>
      callApi(ReverseJournalDocument, { at: settings.at, id: journal.id, date }),
    onSuccess: ({ reverseJournal: id }) => {
      toast.success("Reversal written. Check it, then send it.")
      goTo(`${basePath}/accounting/journals/${id}`)
    },
  })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Reverse {journal.number}</DialogTitle>
          <DialogDescription>
            Posted journals are never changed. This writes a new one that cancels it
            exactly.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            reverse.mutate()
          }}
        >
          <Field data-invalid={reverse.isError}>
            <FieldLabel htmlFor="reversal-date">Date of the reversal</FieldLabel>
            <Input
              id="reversal-date"
              type="date"
              min={journal.date}
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
            {reverse.isError && <FieldError>{messageOf(reverse.error)}</FieldError>}
          </Field>
          <DialogFooter className="mt-6">
            <SubmitButton
              size="default"
              pending={reverse.isPending || isLeaving}
              disabled={!date || reverse.isPending || isLeaving}
            >
              Write reversal
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
