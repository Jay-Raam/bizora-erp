"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { BackLink } from "@/components/common/back-link"
import { ConfirmButton } from "@/components/common/confirm-button"
import { Facts } from "@/components/common/facts"
import { LoadError } from "@/components/common/load-error"
import { PageHeader } from "@/components/common/page-header"
import { SubmitButton } from "@/components/common/submit-button"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import {
  ApproveOrganisationRequestDocument,
  OrganisationRequestDocument,
  RejectOrganisationRequestDocument,
  SetOrganisationLockDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useChange, useRefresh } from "@/lib/use-change"
import { stateName } from "@/shared/india"
import { formatMoment } from "@/shared/moments"
import { formatMoney } from "@/shared/money"
import { rejectionSchema } from "@/shared/onboarding/company.schema"
import { StatusBadge } from "./request-badge"

export function RequestDetail({ id }: { id: string }) {
  const query = useApi(OrganisationRequestDocument, { id })
  const approve = useChange(ApproveOrganisationRequestDocument, "Approved and emailed")
  const [isRejecting, setRejecting] = useState(false)
  const lock = useChange(SetOrganisationLockDocument, "Saved")
  if (query.isPending) return <Skeleton className="h-96" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const request = query.data.organisationRequest

  return (
    <div className="flex flex-col gap-8" data-wide>
      <div>
        <BackLink href="/admin/requests">Organisation requests</BackLink>
        <PageHeader title={request.company}>
          <StatusBadge status={request.status} />
          {request.locked !== null && (
            <ConfirmButton
              variant="outline"
              size="default"
              label={request.locked ? "Unlock details" : "Lock details"}
              title={request.locked ? "Unlock the details?" : "Lock the details again?"}
              description={
                request.locked
                  ? "The company can then change its name, legal name, GSTIN, PAN and address."
                  : "The company can no longer change them."
              }
              confirmLabel={request.locked ? "Unlock" : "Lock"}
              disabled={lock.isPending}
              onConfirm={() => lock.mutate({ id, locked: !request.locked })}
            />
          )}
          {request.status === "pending" && (
            <>
              <Button variant="outline" onClick={() => setRejecting(true)}>
                Reject
              </Button>
              <ConfirmButton
                variant="default"
                size="default"
                label="Approve"
                title={`Approve ${request.company}?`}
                description={`Its organisation is created, and ${request.email} can sign in.`}
                confirmLabel="Approve"
                disabled={approve.isPending}
                onConfirm={() => approve.mutate({ id })}
              />
            </>
          )}
        </PageHeader>
      </div>
      {request.gstinInUse && (
        <Alert variant="destructive">
          <AlertTitle>This GSTIN is already registered</AlertTitle>
          <AlertDescription>
            Another organisation uses it. Check that this is not the same company again.
          </AlertDescription>
        </Alert>
      )}
      <Facts
        facts={[
          { label: "Asked by", value: request.contactName },
          { label: "Email", value: request.email },
          { label: "Asked on", value: formatMoment(request.createdAt) },
          {
            label: "Address",
            value: `${request.line1}, ${request.city}, ${stateName(request.stateCode)} ${request.pin}`,
          },
          { label: "GSTIN", value: request.gstin || "Not registered for GST" },
          { label: "Employees", value: request.size },
          {
            label: "Yearly profit",
            value: request.profit === null ? "Not given" : formatMoney(request.profit),
          },
          {
            label: "Decided",
            value: request.decidedAt
              ? `${formatMoment(request.decidedAt)} by ${request.decidedByName ?? "someone"}`
              : null,
          },
          { label: "Reason", value: request.reason || null },
        ]}
      />
      {isRejecting && <RejectDialog id={id} onClose={() => setRejecting(false)} />}
    </div>
  )
}

function RejectDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const refresh = useRefresh()
  const [reason, setReason] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const reject = useMutation({
    mutationFn: (text: string) =>
      callApi(RejectOrganisationRequestDocument, { id, reason: text }),
    onSuccess: async () => {
      toast.success("Rejected and emailed")
      onClose()
      await refresh()
    },
    onError: (error) => setProblem(messageOf(error)),
  })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reject this request</DialogTitle>
          <DialogDescription>The reason is emailed to the person.</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            const result = rejectionSchema.safeParse(reason)
            if (!result.success) return setProblem(result.error.issues[0].message)
            reject.mutate(result.data)
          }}
        >
          <Field data-invalid={problem !== null}>
            <FieldLabel htmlFor="reason">Reason</FieldLabel>
            <Textarea
              id="reason"
              rows={4}
              value={reason}
              aria-invalid={problem !== null}
              onChange={(event) => {
                setReason(event.target.value)
                setProblem(null)
              }}
            />
            <FieldError>{problem}</FieldError>
          </Field>
          <DialogFooter>
            <SubmitButton size="default" pending={reject.isPending}>
              Reject
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
