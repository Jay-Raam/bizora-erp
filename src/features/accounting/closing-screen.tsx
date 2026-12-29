"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { DividedList } from "@/components/common/divided-list"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SubmitButton } from "@/components/common/submit-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { RecordApproval } from "@/features/approvals/record-approval"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  CloseBooksDocument,
  ClosingDocument,
  ReopenBooksDocument,
  type ClosingQuery,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { addDays, formatDate, todayInIndia } from "@/shared/dates"
import { formatMoment } from "@/shared/moments"

export function ClosingScreen() {
  const { settings, canEverywhere } = useWorkspace()
  const allowed = settings.can("closing.view")
  const closing = useApi(ClosingDocument, { at: settings.at }, { enabled: allowed })
  const [open, setOpen] = useState<"close" | "reopen" | null>(null)
  if (!allowed) return <NoAccess what="accounting" />
  if (closing.isPending) return <Skeleton className="h-72 max-w-2xl" />
  if (closing.isError)
    return <LoadError error={closing.error} onRetry={() => closing.refetch()} />
  const closedThrough = closing.data.organisation.closedThrough ?? null

  return (
    <div className="flex max-w-2xl flex-col gap-8">
      <PageHeader
        title="Closing the books"
        description="After closing, nothing can be added to those days"
      />
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl bg-muted p-5">
        <div>
          <p className="text-sm text-muted-foreground">Closed up to and including</p>
          <p className="mt-0.5 text-2xl font-semibold tracking-tight">
            {closedThrough ? formatDate(closedThrough) : "Nothing is closed"}
          </p>
        </div>
        {(canEverywhere("closing.add") || canEverywhere("closing.edit")) && (
          <div className="flex gap-2">
            {canEverywhere("closing.add") && (
              <Button onClick={() => setOpen("close")}>Close days</Button>
            )}
            {closedThrough && canEverywhere("closing.edit") && (
              <Button
                variant="outline"
                className="bg-background"
                onClick={() => setOpen("reopen")}
              >
                Open days again
              </Button>
            )}
          </div>
        )}
      </div>
      <Earlier closings={closing.data.closings} />
      {open === "close" && (
        <CloseDialog closedThrough={closedThrough} onClose={() => setOpen(null)} />
      )}
      {open === "reopen" && closedThrough && (
        <ReopenDialog closedThrough={closedThrough} onClose={() => setOpen(null)} />
      )}
    </div>
  )
}

function Earlier({ closings }: { closings: ClosingQuery["closings"] }) {
  if (closings.length === 0) return null
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">Earlier changes</h2>
      <DividedList>
        {closings.map((closing) => (
          <Item key={closing.id} className="px-1 py-3">
            <ItemContent>
              <ItemTitle>
                {closing.kind === "close" ? "Closed up to" : "Opened after"}{" "}
                {closing.through ? formatDate(closing.through) : "the very start"}
                {closing.status === "approval" && (
                  <Badge variant="secondary">In approval</Badge>
                )}
                {closing.status === "stopped" && (
                  <Badge variant="outline">Not approved</Badge>
                )}
              </ItemTitle>
              <ItemDescription>
                {closing.createdBy}, {formatMoment(closing.createdAt)}
                {closing.reason && `. ${closing.reason}`}
              </ItemDescription>
              {closing.status === "approval" && (
                <RecordApproval kind="reopening" id={closing.id} />
              )}
            </ItemContent>
          </Item>
        ))}
      </DividedList>
    </section>
  )
}

/** The last day of the month before today, which is what most people close. */
const endOfLastMonth = () => addDays(`${todayInIndia().slice(0, 7)}-01`, -1)

function CloseDialog({
  closedThrough,
  onClose,
}: {
  closedThrough: string | null
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const [through, setThrough] = useState(endOfLastMonth())
  const close = useMutation({
    mutationFn: () => callApi(CloseBooksDocument, { at, through }),
    onSuccess: async () => {
      toast.success(`Books closed up to ${formatDate(through)}`)
      onClose()
      await refresh()
    },
  })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Close days</DialogTitle>
          <DialogDescription>
            For every branch. Corrections then go into a later day.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            close.mutate()
          }}
        >
          <Field data-invalid={close.isError}>
            <FieldLabel htmlFor="through">Close up to and including</FieldLabel>
            <Input
              id="through"
              type="date"
              min={closedThrough ? addDays(closedThrough, 1) : undefined}
              max={addDays(todayInIndia(), -1)}
              value={through}
              onChange={(event) => setThrough(event.target.value)}
            />
            {close.isError && <FieldError>{messageOf(close.error)}</FieldError>}
          </Field>
          <DialogFooter className="mt-6">
            <SubmitButton
              size="default"
              pending={close.isPending}
              disabled={!through || close.isPending}
            >
              Close days
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ReopenDialog({
  closedThrough,
  onClose,
}: {
  closedThrough: string
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const [through, setThrough] = useState("")
  const [reason, setReason] = useState("")
  const reopen = useMutation({
    mutationFn: () =>
      callApi(ReopenBooksDocument, { at, through: through || null, reason }),
    onSuccess: async ({ reopenBooks: waits }) => {
      toast.success(waits ? "Sent for approval" : "Books opened")
      onClose()
      await refresh()
    },
  })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Open days again</DialogTitle>
          <DialogDescription>
            Reports for these days can change afterwards. The reason is kept in history.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault()
            reopen.mutate()
          }}
        >
          <Field>
            <FieldLabel htmlFor="keep-closed">Keep closed up to</FieldLabel>
            <Input
              id="keep-closed"
              type="date"
              max={addDays(closedThrough, -1)}
              value={through}
              onChange={(event) => setThrough(event.target.value)}
            />
            <FieldDescription>Leave it empty to open everything.</FieldDescription>
          </Field>
          <Field data-invalid={reopen.isError}>
            <FieldLabel htmlFor="reason">Reason</FieldLabel>
            <Textarea
              id="reason"
              rows={2}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            {reopen.isError && <FieldError>{messageOf(reopen.error)}</FieldError>}
          </Field>
          <DialogFooter>
            <SubmitButton size="default" pending={reopen.isPending}>
              Open days
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
