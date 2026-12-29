"use client"

import { useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { toast } from "sonner"
import { BackLink } from "@/components/common/back-link"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DividedList } from "@/components/common/divided-list"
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
import { Item, ItemContent, ItemDescription, ItemTitle } from "@/components/ui/item"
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
import { rejectionSchema, remarkSchema } from "@/shared/onboarding/company.schema"
import { StatusBadge } from "./request-badge"
import { RequestSteps } from "./request-steps"

export function RequestDetail({ id }: { id: string }) {
  const query = useApi(OrganisationRequestDocument, { id })
  const [deciding, setDeciding] = useState<Decision | null>(null)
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
              <Button variant="outline" onClick={() => setDeciding("reject")}>
                Reject
              </Button>
              <Button onClick={() => setDeciding("approve")}>Approve</Button>
            </>
          )}
        </PageHeader>
      </div>
      <RequestSteps request={request} />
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
          { label: "Remark", value: request.reason || null },
        ]}
      />
      {request.earlier.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold tracking-tight">Earlier requests</h2>
          <DividedList>
            {request.earlier.map((round) => (
              <Item key={round.createdAt} className="px-1 py-3">
                <ItemContent>
                  <ItemTitle>
                    {formatMoment(round.createdAt)} <StatusBadge status={round.status} />
                  </ItemTitle>
                  <ItemDescription className="line-clamp-none">
                    {round.reason}
                  </ItemDescription>
                </ItemContent>
              </Item>
            ))}
          </DividedList>
        </section>
      )}
      {deciding && (
        <DecideDialog
          id={id}
          decision={deciding}
          company={request.company}
          email={request.email}
          onClose={() => setDeciding(null)}
        />
      )}
    </div>
  )
}

type Decision = "approve" | "reject"

function DecideDialog({
  id,
  decision,
  company,
  email,
  onClose,
}: {
  id: string
  decision: Decision
  company: string
  email: string
  onClose: () => void
}) {
  const approves = decision === "approve"
  const refresh = useRefresh()
  const [reason, setReason] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const decide = useMutation({
    mutationFn: async (text: string) => {
      if (approves)
        await callApi(ApproveOrganisationRequestDocument, { id, remark: text })
      else await callApi(RejectOrganisationRequestDocument, { id, reason: text })
    },
    onSuccess: async () => {
      toast.success(approves ? "Approved and emailed" : "Rejected and emailed")
      onClose()
      await refresh()
    },
    onError: (error) => setProblem(messageOf(error)),
  })
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {approves ? `Approve ${company}?` : `Reject ${company}?`}
          </DialogTitle>
          <DialogDescription>
            {approves
              ? `Its organisation is created, and ${email} can sign in. Only admins see the remark.`
              : "The reason is emailed to the person, who can correct it and send it again."}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            const result = (approves ? remarkSchema : rejectionSchema).safeParse(reason)
            if (!result.success) return setProblem(result.error.issues[0].message)
            decide.mutate(result.data)
          }}
        >
          <Field data-invalid={problem !== null}>
            <FieldLabel htmlFor="reason">{approves ? "Remark" : "Reason"}</FieldLabel>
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
            <SubmitButton size="default" pending={decide.isPending}>
              {approves ? "Approve" : "Reject"}
            </SubmitButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
