"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { FileCheckIcon } from "lucide-react"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  EinvoiceDocument,
  EinvoiceFileDocument,
  RecordEinvoiceDocument,
  type EinvoiceQuery,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { download, fileName } from "@/lib/download"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { todayInIndia } from "@/shared/dates"
import { irnSchema, transportSchema } from "@/shared/trade/einvoice"

/** On an issued invoice or credit note: the file for the portal, and what the portal gave. */
export function EinvoiceButton({ id, number }: { id: string; number: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <FileCheckIcon /> E-invoice
      </Button>
      {open && <EinvoiceDialog id={id} number={number} onClose={() => setOpen(false)} />}
    </>
  )
}

function EinvoiceDialog({
  id,
  number,
  onClose,
}: {
  id: string
  number: string
  onClose: () => void
}) {
  const { settings } = useWorkspace()
  const query = useApi(EinvoiceDocument, { at: settings.at, documentId: id })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>E-invoice of {number}</DialogTitle>
          <DialogDescription>
            Download the file, upload it on the e-invoice portal, then type here what the
            portal gives back.
          </DialogDescription>
        </DialogHeader>
        {query.isPending && <Skeleton className="h-60" />}
        {query.data && (
          <>
            <File id={id} number={number} />
            <Given id={id} given={query.data.einvoice ?? null} onDone={onClose} />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function File({ id, number }: { id: string; number: string }) {
  const { settings } = useWorkspace()
  const [distance, setDistance] = useState("")
  const [vehicleNumber, setVehicle] = useState("")
  const [transporterGstin, setTransporter] = useState("")
  const [problem, setProblem] = useState("")
  const make = useMutation({
    mutationFn: () => {
      // Without a vehicle, only the e-invoice is asked for.
      if (!vehicleNumber && !distance)
        return callApi(EinvoiceFileDocument, { at: settings.at, documentId: id })
      const transport = transportSchema.safeParse({
        distance: Number(distance),
        vehicleNumber,
        transporterGstin,
      })
      if (!transport.success) throw new Error(transport.error.issues[0].message)
      return callApi(EinvoiceFileDocument, {
        at: settings.at,
        documentId: id,
        transport: transport.data,
      })
    },
    onSuccess: ({ einvoiceFile }) => {
      setProblem("")
      download(`${fileName("einvoice", number)}.json`, einvoiceFile, "application/json")
    },
    onError: (error) => setProblem(messageOf(error)),
  })

  return (
    <FieldGroup>
      <p className="text-sm text-muted-foreground">
        For an e-way bill as well, say how the goods travel. Leave these empty otherwise.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="eway-distance">Distance (km)</FieldLabel>
          <Input
            id="eway-distance"
            inputMode="numeric"
            value={distance}
            onChange={(event) => setDistance(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="eway-vehicle">Vehicle number</FieldLabel>
          <Input
            id="eway-vehicle"
            value={vehicleNumber}
            onChange={(event) => setVehicle(event.target.value)}
          />
        </Field>
        <Field className="sm:col-span-2">
          <FieldLabel htmlFor="eway-transporter">Transporter GSTIN (optional)</FieldLabel>
          <Input
            id="eway-transporter"
            value={transporterGstin}
            onChange={(event) => setTransporter(event.target.value)}
          />
        </Field>
      </div>
      {problem && <FieldError>{problem}</FieldError>}
      <SubmitButton
        type="button"
        size="default"
        className="self-start"
        pending={make.isPending}
        disabled={make.isPending}
        onClick={() => make.mutate()}
      >
        Download the file
      </SubmitButton>
    </FieldGroup>
  )
}

function Given({
  id,
  given,
  onDone,
}: {
  id: string
  given: EinvoiceQuery["einvoice"]
  onDone: () => void
}) {
  const { settings } = useWorkspace()
  const [values, setValues] = useState({
    irn: given?.irn ?? "",
    ackNumber: given?.ackNumber ?? "",
    ackDate: given?.ackDate ?? todayInIndia(),
    signedQr: given?.signedQr ?? "",
    ewayBill: given?.ewayBill ?? "",
  })
  const [problem, setProblem] = useState("")
  const save = useChange(RecordEinvoiceDocument, "Saved. It is printed on the invoice.")
  const set = (name: keyof typeof values, value: string) =>
    setValues({ ...values, [name]: value })

  const submit = () => {
    const checked = irnSchema.safeParse(values)
    if (!checked.success) return setProblem(checked.error.issues[0].message)
    setProblem("")
    save.mutate(
      { at: settings.at, documentId: id, ...checked.data },
      { onSuccess: onDone, onError: (error) => toast.error(messageOf(error)) }
    )
  }

  return (
    <FieldGroup className="border-t pt-4">
      <p className="text-sm font-medium">From the portal</p>
      {(
        [
          ["irn", "IRN"],
          ["ackNumber", "Acknowledgement number"],
          ["ewayBill", "E-way bill number (if any)"],
        ] as const
      ).map(([name, label]) => (
        <Field key={name}>
          <FieldLabel htmlFor={`einvoice-${name}`}>{label}</FieldLabel>
          <Input
            id={`einvoice-${name}`}
            autoComplete="off"
            value={values[name]}
            onChange={(event) => set(name, event.target.value)}
          />
        </Field>
      ))}
      <Field>
        <FieldLabel htmlFor="einvoice-date">Acknowledgement date</FieldLabel>
        <Input
          id="einvoice-date"
          type="date"
          value={values.ackDate}
          onChange={(event) => set("ackDate", event.target.value)}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="einvoice-qr">Signed QR code text</FieldLabel>
        <Textarea
          id="einvoice-qr"
          rows={3}
          value={values.signedQr}
          onChange={(event) => set("signedQr", event.target.value)}
        />
      </Field>
      {problem && <FieldError>{problem}</FieldError>}
      <SubmitButton
        type="button"
        size="default"
        className="self-start"
        pending={save.isPending}
        disabled={save.isPending}
        onClick={submit}
      >
        Save
      </SubmitButton>
    </FieldGroup>
  )
}
