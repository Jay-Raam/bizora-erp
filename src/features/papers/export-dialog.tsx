"use client"

import { useMutation } from "@tanstack/react-query"
import { DownloadIcon, MailIcon, MessageCircleIcon } from "lucide-react"
import { useState } from "react"
import { toast } from "sonner"
import { LoadError } from "@/components/common/load-error"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { messageOf } from "@/lib/api"
import { emailPaper, savePaper } from "@/lib/papers"
import { formatDate } from "@/shared/dates"
import { hasPaymentDetails } from "@/shared/documents/document-settings.schema"
import { choicesFor, type PaperChoices } from "@/shared/documents/paper-choices"
import { paperEmailSchema, whatsappLink } from "@/shared/documents/paper-sharing"
import { formatMoney } from "@/shared/money"
import { DOCUMENT_KINDS, type DocumentKind } from "@/shared/trade/document-kinds"
import { usePaperChoices } from "@/stores/paper-choices"
import { ImageField } from "./image-field"
import { PaymentDetailsForm } from "./payment-details-form"
import { pictureOf, useDocumentSettings, type Settings } from "./use-document-settings"

type Paper = {
  id: string
  kind: DocumentKind
  number: string | null
  branchId: string
  dueDate: string
  status: string
  contact: string
  contactEmail: string
  contactPhone: string
  total: number
}

type Props = {
  paper: Paper
  /** Send it to the customer or vendor, and not only save it. */
  sending?: boolean
  onClose: () => void
}

/** Asks what goes on the paper. What is missing can be filled in right here. */
export function ExportDialog({ paper, sending = false, onClose }: Props) {
  const query = useDocumentSettings()
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {sending ? "Send" : "Export"} {paper.number}
          </DialogTitle>
          <DialogDescription>
            Choose what goes on the {DOCUMENT_KINDS[paper.kind].label.toLowerCase()}.
          </DialogDescription>
        </DialogHeader>
        {query.isPending && <Skeleton className="h-60" />}
        {query.isError && (
          <LoadError error={query.error} onRetry={() => query.refetch()} />
        )}
        {query.data && (
          <Choices
            paper={paper}
            sending={sending}
            settings={query.data.documentSettings}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function Choices({
  paper,
  sending,
  settings,
  onClose,
}: Required<Props> & { settings: Settings }) {
  const { organisation, branches, settings: place, canEverywhere } = useWorkspace()
  const { choices, setChoices } = usePaperChoices()
  const asked = choicesFor(paper.kind)
  const mayFillIn = canEverywhere("papers.edit")
  const branch = branches.find((entry) => entry.id === paper.branchId)?.slug
  const maySign =
    branch !== undefined &&
    place.can("signature.add", branch) &&
    paper.status !== "cancelled"
  const signature = pictureOf(settings, "signature")
  const lacksPayment = !hasPaymentDetails(settings.payment)

  // Only what can really be printed counts, whatever was chosen for the last paper.
  const wanted: PaperChoices = {
    ...choices,
    dueDate: asked.dueDate && choices.dueDate,
    payment: asked.payment && choices.payment,
    signature: maySign && choices.signature,
  }
  const isMissing =
    (wanted.payment && lacksPayment) || (wanted.signature && signature === undefined)
  const set = (change: Partial<PaperChoices>) => setChoices({ ...choices, ...change })

  const save = useMutation({
    mutationFn: () => savePaper(organisation.slug, paper.id, wanted),
    onSuccess: () => {
      toast.success(sending ? "PDF saved. Attach it in WhatsApp." : "PDF saved")
      onClose()
    },
    onError: (error) => toast.error(messageOf(error)),
  })

  const what = DOCUMENT_KINDS[paper.kind].label
  const [to, setTo] = useState(paper.contactEmail)
  const [message, setMessage] = useState(
    `Hello ${paper.contact},\nPlease find your ${what.toLowerCase()} attached.`
  )
  const [problem, setProblem] = useState("")
  const send = useMutation({
    mutationFn: (email: { to: string; message: string }) =>
      emailPaper(organisation.slug, paper.id, wanted, email),
    onSuccess: () => {
      toast.success(`Sent to ${to}`)
      onClose()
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
    const text = `Hello ${paper.contact}, ${what.toLowerCase()} ${paper.number} of ${formatMoney(paper.total)} from ${organisation.name}.`
    window.open(whatsappLink(paper.contactPhone, text), "_blank", "noopener")
    save.mutate()
  }

  return (
    <>
      <FieldGroup>
        {sending && (
          <>
            <Field data-invalid={problem !== ""}>
              <FieldLabel htmlFor="paper-to">Email to</FieldLabel>
              <Input
                id="paper-to"
                type="email"
                value={to}
                aria-invalid={problem !== ""}
                onChange={(event) => setTo(event.target.value)}
              />
              <FieldDescription>Replies come to your own email.</FieldDescription>
              {problem !== "" && <FieldError>{problem}</FieldError>}
            </Field>
            <Field>
              <FieldLabel htmlFor="paper-message">Message</FieldLabel>
              <Textarea
                id="paper-message"
                rows={3}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
              />
            </Field>
          </>
        )}
        {asked.dueDate && (
          <Choice
            id="paper-due-date"
            label={asked.dueDateLabel}
            hint={formatDate(paper.dueDate)}
            checked={wanted.dueDate}
            onChange={(dueDate) => set({ dueDate })}
          />
        )}
        {asked.payment && (
          <Choice
            id="paper-payment"
            label="Payment details"
            hint={
              lacksPayment
                ? "Not filled in yet"
                : settings.payment.accountNumber
                  ? `${settings.payment.bankName}, account ending ${settings.payment.accountNumber.slice(-4)}`
                  : settings.payment.upi
            }
            checked={wanted.payment}
            onChange={(payment) => set({ payment })}
          />
        )}
        {wanted.payment &&
          lacksPayment &&
          (mayFillIn ? (
            <div className="rounded-lg border p-4">
              <PaymentDetailsForm payment={settings.payment} />
            </div>
          ) : (
            <AskAdmin what="payment details" />
          ))}
        {maySign && (
          <Choice
            id="paper-signature"
            label="Signature"
            hint={
              signature
                ? settings.signatoryName || "The saved signature"
                : "No signature uploaded yet"
            }
            checked={wanted.signature}
            onChange={(value) => set({ signature: value })}
          />
        )}
        {wanted.signature &&
          !signature &&
          (mayFillIn ? (
            <ImageField kind="signature" image={undefined} />
          ) : (
            <AskAdmin what="signature" />
          ))}
        <Field orientation="horizontal">
          <FieldContent>
            <FieldLabel id="paper-color">Color</FieldLabel>
          </FieldContent>
          <ToggleGroup
            type="single"
            variant="outline"
            aria-labelledby="paper-color"
            value={wanted.color ? "color" : "gray"}
            onValueChange={(value) => value && set({ color: value === "color" })}
          >
            <ToggleGroupItem value="color">Color</ToggleGroupItem>
            <ToggleGroupItem value="gray">Black and white</ToggleGroupItem>
          </ToggleGroup>
        </Field>
      </FieldGroup>
      <DialogFooter>
        {sending ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={save.isPending || isMissing}
              onClick={openWhatsapp}
            >
              <MessageCircleIcon /> WhatsApp
            </Button>
            <SubmitButton
              type="button"
              size="default"
              pending={send.isPending}
              disabled={send.isPending || isMissing}
              onClick={sendEmail}
            >
              {!send.isPending && <MailIcon />} Send email
            </SubmitButton>
          </>
        ) : (
          <SubmitButton
            type="button"
            size="default"
            pending={save.isPending}
            disabled={save.isPending || isMissing}
            onClick={() => save.mutate()}
          >
            {!save.isPending && <DownloadIcon />} Save PDF
          </SubmitButton>
        )}
      </DialogFooter>
    </>
  )
}

function Choice({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string
  label: string
  hint: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <Field orientation="horizontal">
      <FieldContent>
        <FieldLabel htmlFor={id}>{label}</FieldLabel>
        <FieldDescription>{hint}</FieldDescription>
      </FieldContent>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </Field>
  )
}

const AskAdmin = ({ what }: { what: string }) => (
  <p className="text-sm text-muted-foreground">
    Ask somebody who manages the organisation to add the {what} under Settings, Papers and
    logo. Or switch it off here.
  </p>
)
