"use client"

import { useId, useState } from "react"
import { useMutation } from "@tanstack/react-query"
import { LockOpenIcon } from "lucide-react"
import { toast } from "sonner"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  DecideApprovalDocument,
  UnlockApprovalDocument,
} from "@/graphql/generated/graphql"
import { ApiError, callApi, messageOf } from "@/lib/api"
import { useChange, useRefresh } from "@/lib/use-change"

/** Approves or rejects one request. Both need a remark, which stays in the history. */
export function DecisionForm({ id }: { id: string }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const box = useId()
  const [comment, setComment] = useState("")
  const decide = useMutation({
    mutationFn: async (approve: boolean) => {
      if (comment.trim() === "")
        throw new ApiError(
          approve ? "Add a remark." : "Say why, so the person can fix it.",
          "INVALID",
          "comment"
        )
      await callApi(DecideApprovalDocument, { at, id, approve, comment })
      return approve
    },
    onSuccess: async (approved) => {
      toast.success(approved ? "Approved" : "Rejected")
      await refresh()
    },
  })

  return (
    <div className="flex flex-col gap-4">
      <Field data-invalid={decide.isError}>
        <FieldLabel htmlFor={box}>Remark</FieldLabel>
        <Textarea
          id={box}
          rows={2}
          value={comment}
          aria-invalid={decide.isError}
          onChange={(event) => {
            setComment(event.target.value)
            decide.reset()
          }}
        />
        {decide.isError && <FieldError>{messageOf(decide.error)}</FieldError>}
      </Field>
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <SubmitButton
          type="button"
          pending={decide.isPending && decide.variables}
          disabled={decide.isPending}
          onClick={() => decide.mutate(true)}
        >
          Approve
        </SubmitButton>
        <SubmitButton
          type="button"
          variant="outline"
          pending={decide.isPending && !decide.variables}
          disabled={decide.isPending}
          onClick={() => decide.mutate(false)}
        >
          Reject
        </SubmitButton>
      </div>
    </div>
  )
}

/** What this person can do about a waiting request, or why they can do nothing. */
export function RequestTurn({
  request,
}: {
  request: {
    id: string
    status: string
    locked: boolean
    waitsForMe: boolean
    isMine: boolean
    mayUnlock: boolean
  }
}) {
  const { at } = useWorkspace().settings
  const unlock = useChange(
    UnlockApprovalDocument,
    "Unlocked. It starts again from Level 1"
  )
  if (request.status !== "waiting") return null
  if (request.waitsForMe) return <DecisionForm key={request.id} id={request.id} />
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted px-4 py-3 text-sm">
      {request.locked
        ? "The time for this level is over, so nobody can approve it now."
        : request.isMine
          ? "You asked for this, so someone else has to decide it."
          : "This is waiting for someone else."}
      {request.mayUnlock && (
        <Button
          type="button"
          variant="outline"
          className="bg-background"
          disabled={unlock.isPending}
          onClick={() => unlock.mutate({ at, id: request.id })}
        >
          <LockOpenIcon /> Unlock approval
        </Button>
      )}
    </div>
  )
}
