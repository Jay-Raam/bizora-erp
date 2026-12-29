import Link from "next/link"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { RequestSteps } from "./request-steps"
import { REVIEW_NOTE, type RequestStatus } from "@/shared/onboarding/company.schema"

/** Where the newest request of this person stands. Nothing once it was approved. */
export function RequestStatusNote({
  request,
}: {
  request: {
    status: RequestStatus
    company: string
    reason: string
    createdAt: Date
    decidedAt: Date | null
  }
}) {
  if (request.status === "approved") return null
  if (request.status === "pending")
    return (
      <Alert>
        <AlertTitle>{request.company} is waiting for approval</AlertTitle>
        <AlertDescription className="flex flex-col gap-5">
          {REVIEW_NOTE}
          <RequestSteps request={request} />
        </AlertDescription>
      </Alert>
    )
  return (
    <Alert variant="destructive">
      <AlertTitle>{request.company} was not approved</AlertTitle>
      <AlertDescription>
        {request.reason}{" "}
        <Link href="/organisations/new">Correct it and send it again.</Link>
      </AlertDescription>
    </Alert>
  )
}
