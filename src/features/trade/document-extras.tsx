"use client"

import { useId, useRef, useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { BellRingIcon, PaperclipIcon, Trash2Icon } from "lucide-react"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DividedList } from "@/components/common/divided-list"
import { FilePreview } from "@/components/common/file-preview"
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
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Textarea } from "@/components/ui/textarea"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AddDocumentCommentDocument,
  DocumentExtrasDocument,
  RemoveDocumentFileDocument,
  SendPaymentReminderDocument,
  type DocumentExtrasQuery,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { sendRequest, toForm } from "@/lib/send-form"
import { useApi } from "@/lib/use-api"
import { useChange, useRefresh } from "@/lib/use-change"
import { paperEmailSchema } from "@/shared/documents/paper-sharing"
import { MOST_DOCUMENT_FILES } from "@/shared/documents/reminders"
import { formatMoment } from "@/shared/moments"
import { LARGEST_FILE } from "@/shared/people/files"
import type { TradeDocument } from "./document-page"

type Extras = DocumentExtrasQuery["documentExtras"]

/** What people keep with a document: files, what they say about it, and reminders sent. */
export function DocumentExtras({ document }: { document: TradeDocument }) {
  const { at } = useWorkspace().settings
  const extras = useApi(DocumentExtrasDocument, { at, id: document.id }).data
    ?.documentExtras
  if (!extras) return null
  return (
    <>
      {extras.reminders.length > 0 && <Reminders reminders={extras.reminders} />}
      {(extras.files.length > 0 || extras.mayAddFiles) && (
        <Files documentId={document.id} extras={extras} />
      )}
      <Comments documentId={document.id} comments={extras.comments} />
    </>
  )
}

function Reminders({ reminders }: { reminders: Extras["reminders"] }) {
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">Reminders sent</h2>
      <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
        {reminders.map((reminder) => (
          <li key={reminder.id}>
            {formatMoment(reminder.at)}, to {reminder.to}
            {reminder.automatic && ", by itself"}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Files({ documentId, extras }: { documentId: string; extras: Extras }) {
  const { at } = useWorkspace().settings
  const input = useRef<HTMLInputElement>(null)
  const refresh = useRefresh()
  const [shown, setShown] = useState<Extras["files"][number] | null>(null)
  const remove = useChange(RemoveDocumentFileDocument, "File removed")
  const add = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > LARGEST_FILE) throw new Error("A file can have 4 MB at most.")
      await sendRequest(`/api/documents/${documentId}/files`, () =>
        toForm({ organisation: at.organisation, file })
      )
    },
    onSuccess: async () => {
      toast.success("File attached")
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">Files</h2>
        {extras.mayAddFiles && extras.files.length < MOST_DOCUMENT_FILES && (
          <>
            <Input
              ref={input}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              aria-label="Photo or PDF to keep with this"
              className="hidden"
              onChange={(event) => {
                const [file] = event.target.files ?? []
                if (file) add.mutate(file)
                event.target.value = ""
              }}
            />
            <Button
              variant="outline"
              size="sm"
              disabled={add.isPending}
              onClick={() => input.current?.click()}
            >
              <PaperclipIcon /> {add.isPending ? "Attaching" : "Attach a file"}
            </Button>
          </>
        )}
      </div>
      {extras.files.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Keep a photo or PDF here, such as the vendor&apos;s own bill.
        </p>
      ) : (
        <DividedList>
          {extras.files.map((file) => (
            <Item key={file.id} className="px-1 py-3">
              <ItemContent className="min-w-0">
                <ItemTitle className="break-all">{file.name}</ItemTitle>
                <ItemDescription>
                  {file.addedBy}, {formatMoment(file.addedAt)}
                </ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={`See ${file.name}`}
                  onClick={() => setShown(file)}
                >
                  See
                </Button>
                {file.mayRemove && (
                  <ConfirmButton
                    label={<Trash2Icon aria-label={`Remove ${file.name}`} />}
                    title={`Remove ${file.name}?`}
                    description="The file is deleted and cannot be brought back. The history keeps its name."
                    confirmLabel="Remove file"
                    disabled={remove.isPending}
                    onConfirm={() =>
                      remove.mutate({ at, id: documentId, fileId: file.id })
                    }
                  />
                )}
              </ItemActions>
            </Item>
          ))}
        </DividedList>
      )}
      <Sheet open={shown !== null} onOpenChange={(open) => !open && setShown(null)}>
        <SheetContent className="w-full sm:max-w-xl">
          <SheetHeader>
            <SheetTitle className="text-lg break-all">{shown?.name}</SheetTitle>
            <SheetDescription>Attached by {shown?.addedBy}.</SheetDescription>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto px-4 pb-4">
            {shown && (
              <FilePreview
                address={`/api/documents/${documentId}/files?file=${shown.id}&organisation=${encodeURIComponent(at.organisation)}`}
                label={shown.name}
              />
            )}
          </div>
        </SheetContent>
      </Sheet>
    </section>
  )
}

function Comments({
  documentId,
  comments,
}: {
  documentId: string
  comments: Extras["comments"]
}) {
  const { at } = useWorkspace().settings
  const box = useId()
  const refresh = useRefresh()
  const [text, setText] = useState("")
  const add = useMutation({
    mutationFn: () => callApi(AddDocumentCommentDocument, { at, id: documentId, text }),
    onSuccess: async () => {
      setText("")
      await refresh()
    },
  })
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">Comments</h2>
      <form
        className="flex flex-col items-start gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          add.mutate()
        }}
      >
        <Field data-invalid={add.isError}>
          <FieldLabel htmlFor={box}>Only people of this organisation see it</FieldLabel>
          <Textarea
            id={box}
            rows={2}
            maxLength={1000}
            value={text}
            aria-invalid={add.isError}
            onChange={(event) => {
              setText(event.target.value)
              add.reset()
            }}
          />
          {add.isError && <FieldError>{messageOf(add.error)}</FieldError>}
        </Field>
        <SubmitButton
          size="default"
          variant="outline"
          pending={add.isPending}
          disabled={text.trim() === "" || add.isPending}
        >
          Add comment
        </SubmitButton>
      </form>
      {comments.length > 0 && (
        <ul className="mt-5 flex flex-col divide-y border-t text-sm">
          {comments.map((comment) => (
            <li key={comment.id} className="py-3">
              <p className="break-words whitespace-pre-wrap">{comment.text}</p>
              <p className="mt-1 text-muted-foreground">
                {comment.author}, {formatMoment(comment.at)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** Emails the customer that an invoice is still open. */
export function RemindButton({ document }: { document: TradeDocument }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const [open, setOpen] = useState(false)
  const [to, setTo] = useState(document.contactEmail)
  const [message, setMessage] = useState("")
  const send = useMutation({
    mutationFn: async () => {
      const checked = paperEmailSchema.safeParse({ to: to.trim(), message })
      if (!checked.success) throw new Error(checked.error.issues[0].message)
      await callApi(SendPaymentReminderDocument, {
        at,
        id: document.id,
        ...checked.data,
      })
    },
    onSuccess: async () => {
      toast.success("Reminder sent")
      setOpen(false)
      await refresh()
    },
  })
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <BellRingIcon /> Remind
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remind {document.contact}</DialogTitle>
            <DialogDescription>
              The email says what is still open on {document.number}, when it was due and
              how to pay.
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              send.mutate()
            }}
          >
            <Field data-invalid={send.isError}>
              <FieldLabel htmlFor="remind-to">Email</FieldLabel>
              <Input
                id="remind-to"
                type="email"
                value={to}
                aria-invalid={send.isError}
                onChange={(event) => {
                  setTo(event.target.value)
                  send.reset()
                }}
              />
              {send.isError && <FieldError>{messageOf(send.error)}</FieldError>}
            </Field>
            <Field>
              <FieldLabel htmlFor="remind-message">Add a message (optional)</FieldLabel>
              <Textarea
                id="remind-message"
                rows={3}
                maxLength={1000}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
              />
            </Field>
            <DialogFooter>
              <SubmitButton size="default" pending={send.isPending}>
                Send reminder
              </SubmitButton>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
