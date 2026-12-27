"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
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
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  MarkReturnFiledDocument,
  UndoReturnFiledDocument,
  type GstReturnQuery,
} from "@/graphql/generated/graphql"
import { ApiError, callApi, messageOf } from "@/lib/api"
import { useRefresh } from "@/lib/use-change"
import { formatMonth, todayInIndia } from "@/shared/dates"
import type { TaxAmounts } from "@/shared/gst-returns/set-off"
import { FORM_LABELS } from "./forms"

const fieldOf = (error: unknown) => (error instanceof ApiError ? error.field : undefined)

export function FiledDialog({
  view,
  gstin,
  opening,
  onClose,
}: {
  view: GstReturnQuery["gstReturn"]
  gstin: string
  opening: TaxAmounts
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const [filedOn, setFiledOn] = useState(todayInIndia())
  const [reference, setReference] = useState("")
  const file = useMutation({
    mutationFn: () =>
      callApi(MarkReturnFiledDocument, {
        at,
        gstin,
        form: view.form,
        month: view.month,
        opening,
        filedOn,
        reference,
      }),
    onSuccess: async () => {
      toast.success("Marked as filed. The month is locked.")
      onClose()
      await refresh()
    },
  })
  const wrong = fieldOf(file.error)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {FORM_LABELS[view.form]} of {formatMonth(view.month)}
          </DialogTitle>
          <DialogDescription>
            File it on the government&apos;s portal first. This only remembers that, and
            locks the month so that the figures stay as you filed them.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault()
            file.mutate()
          }}
        >
          <Field data-invalid={wrong === "reference"}>
            <FieldLabel htmlFor="reference">Acknowledgement number (ARN)</FieldLabel>
            <Input
              id="reference"
              autoComplete="off"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
            <FieldDescription>The portal shows it after filing.</FieldDescription>
            {wrong === "reference" && <FieldError>{messageOf(file.error)}</FieldError>}
          </Field>
          <Field data-invalid={wrong === "filedOn"}>
            <FieldLabel htmlFor="filedOn">Filed on</FieldLabel>
            <Input
              id="filedOn"
              type="date"
              value={filedOn}
              max={todayInIndia()}
              onChange={(event) => setFiledOn(event.target.value)}
            />
            {wrong === "filedOn" && <FieldError>{messageOf(file.error)}</FieldError>}
          </Field>
          {file.isError && wrong !== "reference" && wrong !== "filedOn" && (
            <FieldError>{messageOf(file.error)}</FieldError>
          )}
          <DialogFooter>
            <SubmitButton
              size="default"
              pending={file.isPending}
              disabled={!filedOn || file.isPending}
            >
              Mark as filed
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function UndoDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const [reason, setReason] = useState("")
  const undo = useMutation({
    mutationFn: () => callApi(UndoReturnFiledDocument, { at, id, reason }),
    onSuccess: async () => {
      toast.success("The month is open again")
      onClose()
      await refresh()
    },
  })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Open this month again?</DialogTitle>
          <DialogDescription>
            Only when it was marked by mistake. A return that is really filed cannot be
            taken back on the portal.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault()
            undo.mutate()
          }}
        >
          <Field data-invalid={undo.isError}>
            <FieldLabel htmlFor="reason">Reason</FieldLabel>
            <Input
              id="reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            {undo.isError && <FieldError>{messageOf(undo.error)}</FieldError>}
          </Field>
          <DialogFooter>
            <SubmitButton size="default" pending={undo.isPending}>
              Open the month
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
