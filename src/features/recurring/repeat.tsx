"use client"

import { useState } from "react"
import { RepeatIcon } from "lucide-react"
import { ConfirmButton } from "@/components/common/confirm-button"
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
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  RecurringInvoicesDocument,
  SetRecurringDocument,
  StopRecurringDocument,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { addMonths, formatDate, todayInIndia } from "@/shared/dates"
import { EVERY, EVERY_LABELS, type Every } from "@/shared/trade/recurring"

/** On an issued invoice: says whether it repeats, and sets that up. */
export function Repeat({
  invoiceId,
  mayWrite,
}: {
  invoiceId: string
  mayWrite: boolean
}) {
  const { settings } = useWorkspace()
  const [open, setOpen] = useState(false)
  const query = useApi(RecurringInvoicesDocument, {
    at: settings.at,
    sourceId: invoiceId,
  })
  const stop = useChange(StopRecurringDocument, "It no longer repeats")
  const schedule = query.data?.recurringInvoices.rows.find((row) => row.active)

  return (
    <>
      {schedule ? (
        <p className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <RepeatIcon className="size-4" aria-hidden />
          <span>
            {EVERY_LABELS[schedule.every]}. Next draft on {formatDate(schedule.nextOn)}.
            {schedule.problem && ` ${schedule.problem}`}
          </span>
          {mayWrite && (
            <ConfirmButton
              label="Stop"
              title="Stop repeating?"
              description="Drafts that were already written stay."
              confirmLabel="Stop repeating"
              disabled={stop.isPending}
              onConfirm={() => stop.mutate({ at: settings.at, id: schedule.id })}
            />
          )}
        </p>
      ) : (
        mayWrite &&
        !query.isPending && (
          <Button variant="outline" onClick={() => setOpen(true)}>
            <RepeatIcon /> Repeat
          </Button>
        )
      )}
      {open && <RepeatDialog invoiceId={invoiceId} onClose={() => setOpen(false)} />}
    </>
  )
}

function RepeatDialog({
  invoiceId,
  onClose,
}: {
  invoiceId: string
  onClose: () => void
}) {
  const { settings } = useWorkspace()
  const [every, setEvery] = useState<Every>("month")
  const [startsOn, setStartsOn] = useState(() => addMonths(todayInIndia(), 1))
  const [endsOn, setEndsOn] = useState("")
  const save = useChange(SetRecurringDocument, "It will repeat")

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Repeat this invoice</DialogTitle>
          <DialogDescription>
            A draft is written on each day. You check it and issue it.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="repeat-every">How often</FieldLabel>
            <NativeSelect
              id="repeat-every"
              className="w-full"
              value={every}
              onChange={(event) => setEvery(event.target.value as Every)}
            >
              {EVERY.map((entry) => (
                <NativeSelectOption key={entry} value={entry}>
                  {EVERY_LABELS[entry]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <Field>
            <FieldLabel htmlFor="repeat-starts">First draft on</FieldLabel>
            <Input
              id="repeat-starts"
              type="date"
              value={startsOn}
              onChange={(event) => setStartsOn(event.target.value)}
            />
            <FieldDescription>Today writes the first draft at once.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="repeat-ends">Last day (optional)</FieldLabel>
            <Input
              id="repeat-ends"
              type="date"
              value={endsOn}
              onChange={(event) => setEndsOn(event.target.value)}
            />
          </Field>
        </FieldGroup>
        <DialogFooter>
          <SubmitButton
            type="button"
            size="default"
            pending={save.isPending}
            disabled={save.isPending || startsOn === ""}
            onClick={() =>
              save.mutate(
                {
                  at: settings.at,
                  sourceId: invoiceId,
                  every,
                  startsOn,
                  endsOn: endsOn || null,
                },
                { onSuccess: onClose }
              )
            }
          >
            Start repeating
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
