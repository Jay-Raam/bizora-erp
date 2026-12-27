"use client"

import { useState } from "react"
import Link from "next/link"
import { useMutation } from "@tanstack/react-query"
import { ArrowRightIcon, CheckIcon, CircleDotIcon, CircleIcon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { LoadError } from "@/components/common/load-error"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { Textarea } from "@/components/ui/textarea"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { FilePreview } from "@/components/common/file-preview"
import {
  ApprovalDocument,
  DecideApprovalDocument,
  type ApprovalQuery,
} from "@/graphql/generated/graphql"
import { ApiError, callApi, messageOf } from "@/lib/api"
import { useApi } from "@/lib/use-api"
import { useRefresh } from "@/lib/use-change"
import { formatMoment } from "@/shared/moments"
import { formatMoney } from "@/shared/money"
import { ApprovalStatusBadge, kindLabel, TimeLeft } from "./approval-text"

type Approval = ApprovalQuery["approval"]
type Step = Approval["steps"][number]

export function ApprovalDetail({ id }: { id: string }) {
  const { settings, basePath } = useWorkspace()
  const query = useApi(ApprovalDocument, { at: settings.at, id })
  if (query.isPending) return <Skeleton className="h-96" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const { approval } = query.data

  return (
    <div className="flex flex-col gap-7">
      <div>
        <p className="text-sm text-muted-foreground">
          {kindLabel(approval.kind)}, {approval.branch ?? "whole organisation"}
        </p>
        <h2 className="mt-0.5 text-2xl font-semibold tracking-tight">{approval.title}</h2>
        {approval.amount != null && (
          <p className="mt-1 text-3xl font-semibold tracking-tight">
            {formatMoney(approval.amount)}
          </p>
        )}
        <p className="mt-2 text-sm text-muted-foreground">
          {approval.summary}. Asked by {approval.requestedBy},{" "}
          {formatMoment(approval.requestedAt)}.
        </p>
        {approval.path !== "" && (
          <Button variant="link" asChild className="mt-1 h-auto p-0">
            <Link href={basePath + approval.path}>Open the record</Link>
          </Button>
        )}
      </div>

      {approval.attachment && (
        <FilePreview
          address={`${approval.attachment}?organisation=${encodeURIComponent(settings.at.organisation)}`}
          label="The attached file"
        />
      )}

      <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2">
        {approval.details.map((detail, index) => (
          <div key={index}>
            <dt className="text-muted-foreground">{detail.label}</dt>
            <dd className="mt-0.5 flex flex-wrap items-center gap-1.5 font-medium">
              {detail.before && (
                <>
                  <s className="font-normal text-muted-foreground">{detail.before}</s>
                  <ArrowRightIcon
                    className="size-3.5 text-muted-foreground"
                    aria-label="changed to"
                  />
                </>
              )}
              {detail.value}
            </dd>
          </div>
        ))}
      </dl>

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Approval steps</h3>
          {approval.status === "waiting" ? (
            <TimeLeft dueAt={approval.dueAt} />
          ) : (
            <ApprovalStatusBadge status={approval.status} />
          )}
        </div>
        <p className="mb-3 text-sm text-muted-foreground">Rule: {approval.ruleName}</p>
        <Steps steps={approval.steps} />
      </section>

      {approval.waitsForMe ? (
        <DecisionForm key={approval.id} id={approval.id} />
      ) : (
        approval.status === "waiting" && (
          <p className="rounded-lg bg-muted px-4 py-3 text-sm">
            {approval.isMine
              ? "You asked for this, so someone else has to decide it."
              : "This is waiting for someone else."}
          </p>
        )
      )}
    </div>
  )
}

const STEP_ICONS = {
  done: <CheckIcon className="size-5 text-primary" aria-label="Done" />,
  current: <CircleDotIcon className="size-5 text-primary" aria-label="Now" />,
  later: <CircleIcon className="size-5 text-muted-foreground" aria-label="Later" />,
  stopped: <XIcon className="size-5 text-destructive" aria-label="Stopped here" />,
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ItemGroup className="gap-0">
      {steps.map((step, index) => (
        <Item key={index} role="listitem" size="sm" className="items-start px-0">
          <ItemMedia>{STEP_ICONS[step.state as keyof typeof STEP_ICONS]}</ItemMedia>
          <ItemContent>
            <ItemTitle>{step.label}</ItemTitle>
            {step.people.map((person, position) => (
              <ItemDescription key={position} className="line-clamp-none">
                {describePerson(person)}
              </ItemDescription>
            ))}
          </ItemContent>
        </Item>
      ))}
    </ItemGroup>
  )
}

function describePerson(person: Step["people"][number]): string {
  if (!person.decision)
    return person.escalated
      ? `${person.name}, asked because nobody else decided`
      : person.name
  const who = person.decidedBy ? `${person.decidedBy} for ${person.name}` : person.name
  const when = person.at ? `, ${formatMoment(person.at)}` : ""
  return `${who} ${person.decision}${when}${person.comment ? `: "${person.comment}"` : ""}`
}

function DecisionForm({ id }: { id: string }) {
  const { at } = useWorkspace().settings
  const refresh = useRefresh()
  const [comment, setComment] = useState("")
  const decide = useMutation({
    mutationFn: async (approve: boolean) => {
      if (!approve && comment.trim() === "") {
        throw new ApiError("Say why, so the person can fix it.", "INVALID", "comment")
      }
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
        <FieldLabel htmlFor="comment">Comment</FieldLabel>
        <Textarea
          id="comment"
          rows={2}
          value={comment}
          aria-invalid={decide.isError}
          placeholder="Needed if you reject"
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
