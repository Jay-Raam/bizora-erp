"use client"

import Link from "next/link"
import { ArrowRightIcon } from "lucide-react"
import { LoadError } from "@/components/common/load-error"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { FilePreview } from "@/components/common/file-preview"
import { ApprovalDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { formatMoment } from "@/shared/moments"
import { formatMoney } from "@/shared/money"
import { ApprovalStatusBadge, kindLabel, TimeLeft } from "./approval-text"
import { RequestTurn } from "./decision-form"
import { LevelCards } from "./level-cards"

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
          <h3 className="font-semibold">Approval levels</h3>
          {approval.status === "waiting" && !approval.locked ? (
            <TimeLeft dueAt={approval.dueAt} />
          ) : (
            <ApprovalStatusBadge status={approval.status} locked={approval.locked} />
          )}
        </div>
        <p className="mb-3 text-sm text-muted-foreground">Rule: {approval.ruleName}</p>
        <LevelCards steps={approval.steps} />
      </section>

      <RequestTurn request={approval} />
    </div>
  )
}
