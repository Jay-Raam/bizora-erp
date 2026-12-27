"use client"

import { zodResolver } from "@hookform/resolvers/zod"
import { Controller, useForm } from "react-hook-form"
import { toast } from "sonner"
import type { z } from "zod"
import { SubmitButton } from "@/components/common/submit-button"
import { TextField } from "@/components/common/text-field"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { CreateNoteDocument } from "@/graphql/generated/graphql"
import { callApi } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { onlyByButton } from "@/lib/only-by-button"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { todayInIndia } from "@/shared/dates"
import { formatQuantity } from "@/shared/money"
import { DOCUMENT_KINDS } from "@/shared/trade/document-kinds"
import { noteFormSchema, type NoteFormInput } from "@/shared/trade/document.schema"
import type { TradeDocument } from "./document-page"

/** Takes back part of an invoice or bill. The amounts and the GST follow from the quantities. */
export function NoteDialog({
  document,
  onClose,
}: {
  document: TradeDocument
  onClose: () => void
}) {
  const { settings, basePath } = useWorkspace()
  const { goTo, isLeaving } = useGoTo()
  const refresh = useRefresh()
  const kind = document.kind === "invoice" ? "creditNote" : "debitNote"
  const { label, path } = DOCUMENT_KINDS[kind]
  const lines = document.lines.filter((line) => line.left > 0)
  const form = useForm<NoteFormInput, unknown, z.output<typeof noteFormSchema>>({
    resolver: zodResolver(noteFormSchema),
    defaultValues: {
      date: todayInIndia(),
      reason: "",
      returnsStock: true,
      lines: lines.map((line) => ({ lineId: line.id, quantity: "" })),
    },
  })
  const { errors, isSubmitting } = form.formState

  const submit = form.handleSubmit(async (values) => {
    try {
      const { createNote: note } = await callApi(CreateNoteDocument, {
        at: settings.at,
        sourceId: document.id,
        values,
      })
      toast.success(
        note.status === "approval" ? `${label} sent for approval` : `${label} issued`
      )
      goTo(`${basePath}${path}/${note.id}`)
      await refresh()
    } catch (error) {
      showFormError(form, error)
    }
  })

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {label} for {document.number}
          </DialogTitle>
          <DialogDescription>
            Enter how much is taken back. The amount and the GST follow from it.
          </DialogDescription>
        </DialogHeader>
        <form
          onKeyDown={onlyByButton}
          noValidate
          onSubmit={submit}
          className="flex flex-col gap-5"
        >
          <div className="flex flex-col divide-y border-y">
            {lines.map((line, index) => (
              <TextField
                key={line.id}
                className="grid grid-cols-[1fr_7rem] items-center gap-x-4 py-3"
                label={`${line.description} (up to ${formatQuantity(line.left)} ${line.unit})`}
                inputMode="decimal"
                placeholder="0"
                registration={form.register(`lines.${index}.quantity`)}
                error={errors.lines?.[index]?.quantity}
              />
            ))}
          </div>
          <FieldError
            errors={[errors.lines?.root, errors.lines as { message?: string }]}
          />
          <div className="grid gap-5 sm:grid-cols-[1fr_10rem]">
            <TextField
              label="Reason"
              placeholder="Damaged in transport"
              registration={form.register("reason")}
              error={errors.reason}
            />
            <TextField
              label="Date"
              type="date"
              registration={form.register("date")}
              error={errors.date}
            />
          </div>
          <Controller
            control={form.control}
            name="returnsStock"
            render={({ field }) => (
              <Field orientation="horizontal">
                <Checkbox
                  id="returnsStock"
                  checked={field.value}
                  onCheckedChange={(checked) => field.onChange(checked === true)}
                />
                <FieldLabel htmlFor="returnsStock" className="font-normal">
                  {kind === "creditNote"
                    ? "The goods came back into stock"
                    : "The goods go back to the vendor"}
                </FieldLabel>
              </Field>
            )}
          />
          <FieldError errors={[errors.root]} />
          <DialogFooter>
            <SubmitButton size="default" pending={isSubmitting || isLeaving}>
              Issue {label.toLowerCase()}
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
