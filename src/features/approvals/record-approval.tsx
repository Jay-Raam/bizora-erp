"use client"

import { ChevronDownIcon } from "lucide-react"
import { StepLine, type LineState, type LineStep } from "@/components/common/step-line"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ApprovalPreviewDocument,
  RecordApprovalsDocument,
  type RecordApprovalsQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import type { ApprovalKind } from "@/shared/approvals/approval.schema"
import { formatMoment } from "@/shared/moments"
import { ApprovalStatusBadge, TimeLeft } from "./approval-text"
import { RequestTurn } from "./decision-form"
import { LevelCards, type Level } from "./level-cards"

type Round = RecordApprovalsQuery["recordApprovals"][number]

/** The approval of one record on its own page. Shows nothing when none was ever asked for. */
export function RecordApproval({ kind, id }: { kind: ApprovalKind; id: string }) {
  const { at } = useWorkspace().settings
  const rounds = useApi(RecordApprovalsDocument, { at, kind, id }).data?.recordApprovals
  if (!rounds || rounds.length === 0) return null
  const [latest, ...earlier] = rounds
  const waiting = latest.status === "waiting"
  return (
    <section
      aria-label="Approval"
      className="flex flex-col gap-5 rounded-xl border p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight">Approval</h2>
        {/* While it waits, the steps say so already. Only the time left is news. */}
        {waiting && !latest.locked ? (
          <TimeLeft dueAt={latest.dueAt} />
        ) : (
          <ApprovalStatusBadge status={latest.status} locked={latest.locked} />
        )}
      </div>
      <StepLine steps={lineOf(latest)} />
      <RequestTurn request={latest} />
      <Collapsible>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="-ml-2.5">
            <ChevronDownIcon /> Levels and history
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="flex flex-col gap-5 pt-3">
          <LevelCards steps={latest.steps} />
          {earlier.map((round) => (
            <div key={round.id} className="flex flex-col gap-3 border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-muted-foreground">
                  Sent by {round.requestedBy}, {formatMoment(round.requestedAt)}
                </span>
                <ApprovalStatusBadge status={round.status} locked={false} />
              </div>
              <LevelCards steps={round.steps} />
            </div>
          ))}
        </CollapsibleContent>
      </Collapsible>
    </section>
  )
}

function lineOf(round: Round): LineStep[] {
  return [
    {
      title: "Sent",
      text: `${round.requestedBy}, ${formatMoment(round.requestedAt)}`,
      state: "done",
    },
    ...round.steps.map((step, index) => ({
      title: `Level ${index + 1}`,
      text: whoIsIt(step),
      state: step.state as LineState,
    })),
    { title: "Approved", state: round.status === "approved" ? "done" : "later" },
  ]
}

/** Who decided a level, or else who can. */
function whoIsIt(step: Level): string {
  const decided = step.people.filter((person) => person.decision)
  if (decided.length > 0)
    return decided.map((person) => person.decidedBy ?? person.name).join(", ")
  return step.people.length > 0
    ? step.people.map((person) => person.name).join(", ")
    : step.label
}

type Facts = { kind: ApprovalKind; branchId?: string | null; amount?: number | null }

/** The levels something would go through if this person sent it now. Empty when none. */
export function useApprovalPreview({ kind, branchId, amount }: Facts, enabled = true) {
  const { at } = useWorkspace().settings
  const variables = { at, kind, branchId: branchId ?? null, amount: amount ?? null }
  return (
    useApi(ApprovalPreviewDocument, variables, { enabled }).data?.approvalPreview ?? []
  )
}

/** Shown on a draft, so that everybody knows beforehand who will decide. */
export function ApprovalAhead({ levels }: { levels: { label: string }[] }) {
  if (levels.length === 0) return null
  return (
    <section
      aria-label="Approval"
      className="flex flex-col gap-5 rounded-xl border border-dashed p-4 sm:p-5"
    >
      <h2 className="text-lg font-semibold tracking-tight">This needs approval</h2>
      <StepLine
        steps={[
          { title: "Not sent yet", state: "current" },
          ...levels.map((level, index) => ({
            title: `Level ${index + 1}`,
            text: level.label,
            state: "later" as const,
          })),
          { title: "Approved", state: "later" },
        ]}
      />
    </section>
  )
}
