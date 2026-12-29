import { StepLine } from "@/components/common/step-line"
import { formatMoment } from "@/shared/moments"
import type { RequestStatus } from "@/shared/onboarding/company.schema"

type Moment = string | Date | null | undefined
const show = (moment: Moment) =>
  moment ? formatMoment(new Date(moment).toISOString()) : undefined

/** Registered, looked at by the admin, approved. */
export function RequestSteps({
  request,
}: {
  request: { status: RequestStatus; createdAt: Moment; decidedAt: Moment }
}) {
  const { status, createdAt, decidedAt } = request
  return (
    <StepLine
      steps={[
        { title: "Registered", text: show(createdAt), state: "done" },
        {
          title: "Admin review",
          text: status === "rejected" ? "Not approved" : show(decidedAt),
          state: { pending: "current", approved: "done", rejected: "stopped" }[status] as
            "current" | "done" | "stopped",
        },
        { title: "Approved", state: status === "approved" ? "done" : "later" },
      ]}
    />
  )
}
