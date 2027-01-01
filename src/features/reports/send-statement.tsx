import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { DownloadIcon, MailIcon, MessageCircleIcon } from "lucide-react"
import { toast } from "sonner"
import { LoadError } from "@/components/common/load-error"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { ContactDocument, type ContactQuery } from "@/graphql/generated/graphql"
import { messageOf } from "@/lib/api"
import { emailStatement, saveStatement } from "@/lib/papers"
import { useApi } from "@/lib/use-api"
import { formatDate, type Period } from "@/shared/dates"
import { paperEmailSchema, whatsappLink } from "@/shared/documents/paper-sharing"

type Props = { contactId: string; period: Period }

/** The statement as a PDF: saved, emailed to the customer, or for WhatsApp. */
export function SendStatement({ contactId, period }: Props) {
  const { at } = useWorkspace().settings
  const [open, setOpen] = useState(false)
  const query = useApi(ContactDocument, { at, id: contactId }, { enabled: open })
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <MailIcon /> Send
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Send statement</DialogTitle>
          <DialogDescription>
            {formatDate(period.from)} to {formatDate(period.to)}, as a PDF with your bank
            details.
          </DialogDescription>
        </DialogHeader>
        {query.isPending && <Skeleton className="h-48" />}
        {query.isError && (
          <LoadError error={query.error} onRetry={() => query.refetch()} />
        )}
        {query.data && (
          <SendForm
            contact={query.data.contact}
            period={period}
            onDone={() => setOpen(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function SendForm({
  contact,
  period,
  onDone,
}: {
  contact: ContactQuery["contact"]
  period: Period
  onDone: () => void
}) {
  const { at, can, organisation } = useWorkspace()
  const asked = { at, contactId: contact.id, ...period }
  const [to, setTo] = useState(contact.email)
  const [message, setMessage] = useState(
    `Hello ${contact.name},\nPlease find your statement attached.`
  )
  const [problem, setProblem] = useState("")
  const save = useMutation({
    mutationFn: () => saveStatement(asked),
    onSuccess: () => toast.success("PDF saved"),
    onError: (error) => toast.error(messageOf(error)),
  })
  const send = useMutation({
    mutationFn: (email: { to: string; message: string }) => emailStatement(asked, email),
    onSuccess: () => {
      toast.success(`Sent to ${to}`)
      onDone()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  const sendEmail = () => {
    const email = paperEmailSchema.safeParse({ to: to.trim(), message })
    if (!email.success) return setProblem(email.error.issues[0].message)
    setProblem("")
    send.mutate(email.data)
  }
  // WhatsApp takes no file from a link, so the PDF is saved for the person to attach.
  const openWhatsapp = () => {
    const text = `Hello ${contact.name}, here is your statement from ${organisation.name}, ${formatDate(period.from)} to ${formatDate(period.to)}.`
    window.open(whatsappLink(contact.phone, text), "_blank", "noopener")
    save.mutate()
  }
  return (
    <>
      <FieldGroup>
        <Field data-invalid={problem !== ""}>
          <FieldLabel htmlFor="statement-to">Email to</FieldLabel>
          <Input
            id="statement-to"
            type="email"
            value={to}
            aria-invalid={problem !== ""}
            onChange={(event) => setTo(event.target.value)}
          />
          <FieldDescription>Replies come to your own email.</FieldDescription>
          {problem !== "" && <FieldError>{problem}</FieldError>}
        </Field>
        <Field>
          <FieldLabel htmlFor="statement-message">Message</FieldLabel>
          <Textarea
            id="statement-message"
            rows={3}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button variant="outline" disabled={save.isPending} onClick={() => save.mutate()}>
          <DownloadIcon /> Save PDF
        </Button>
        <Button variant="outline" disabled={save.isPending} onClick={openWhatsapp}>
          <MessageCircleIcon /> WhatsApp
        </Button>
        {can("invoice.add") && (
          <SubmitButton
            type="button"
            size="default"
            pending={send.isPending}
            onClick={sendEmail}
          >
            {!send.isPending && <MailIcon />} Send email
          </SubmitButton>
        )}
      </DialogFooter>
    </>
  )
}
