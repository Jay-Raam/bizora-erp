"use client"

import { useState } from "react"
import { ArrowRightIcon, ArrowUpIcon, CheckIcon, PlusIcon } from "lucide-react"
import { DividedList } from "@/components/common/divided-list"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ApprovalRulesDocument,
  MoveApprovalRuleUpDocument,
  type ApprovalRulesQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import {
  ALL_APPROVAL_KINDS,
  APPROVAL_KINDS,
  type ApprovalKind,
  type ApprovalRuleValues,
  type ApprovalStep,
} from "@/shared/approvals/approval.schema"
import { describeMinutes } from "@/shared/approvals/time"
import { ApprovalRuleSheet } from "./approval-rule-sheet"
import { useRuleText } from "./use-rule-text"

/** The saved document has the same shape as the form. The server checked it when it was saved. */
export type Rule = Omit<
  ApprovalRulesQuery["approvalRules"][number],
  "conditions" | "steps"
> &
  Pick<ApprovalRuleValues, "conditions" | "steps">

/** People cannot approve these for themselves, also not without a rule. */
const ASKS_MANAGER: ReadonlySet<ApprovalKind> = new Set(["leave", "attendance"])

export function ApprovalRulesSettings() {
  const { settings, canEverywhere } = useWorkspace()
  const allowed = canEverywhere("approvalRule.view")
  const rules = useApi(ApprovalRulesDocument, { at: settings.at }, { enabled: allowed })
  const [editing, setEditing] = useState<{
    kind: ApprovalKind
    rule: Rule | null
  } | null>(null)
  if (!allowed) return <NoAccess what="approval rules" />

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <PageHeader
        title="Approval rules"
        description="The first rule that fits is used. When none fits, no approval is needed. Only for their own leave and attendance people always ask their manager."
      />
      {rules.isPending && <Skeleton className="h-72" />}
      {rules.isError && <LoadError error={rules.error} onRetry={() => rules.refetch()} />}
      {rules.data &&
        ALL_APPROVAL_KINDS.map((kind) => (
          <RuleList
            key={kind}
            kind={kind}
            rules={(rules.data.approvalRules as Rule[]).filter(
              (rule) => rule.kind === kind
            )}
            onEdit={(rule) => setEditing({ kind, rule })}
          />
        ))}
      {editing && <ApprovalRuleSheet {...editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function RuleList({
  kind,
  rules,
  onEdit,
}: {
  kind: ApprovalKind
  rules: Rule[]
  onEdit: (rule: Rule | null) => void
}) {
  const { settings, canEverywhere } = useWorkspace()
  const { at } = settings
  const mayEdit = canEverywhere("approvalRule.edit")
  const { describeWhen, describeWho } = useRuleText()
  const moveUp = useChange(MoveApprovalRuleUpDocument, "Order saved")
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-lg font-semibold tracking-tight">
          {APPROVAL_KINDS[kind].label}
        </h2>
        {canEverywhere("approvalRule.add") && (
          <Button variant="outline" size="sm" onClick={() => onEdit(null)}>
            <PlusIcon /> Add rule
          </Button>
        )}
      </div>
      {rules.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-3 text-sm text-muted-foreground">
          {ASKS_MANAGER.has(kind)
            ? "No rule yet. The manager decides what people ask for themselves. What HR enters needs no approval."
            : "No rule yet, so these need no approval."}
        </p>
      ) : (
        <DividedList>
          {rules.map((rule, index) => (
            <Item key={rule.id} className="items-start px-1 py-3">
              <ItemContent className="min-w-0">
                <ItemTitle>
                  {index + 1}. {rule.name}
                  {!rule.active && <Badge variant="outline">Off</Badge>}
                </ItemTitle>
                <ItemDescription className="line-clamp-none">
                  {describeWhen(rule.conditions)}
                </ItemDescription>
                <LevelRow steps={rule.steps} describeWho={describeWho} />
              </ItemContent>
              {mayEdit && (
                <ItemActions>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Move ${rule.name} up`}
                    disabled={index === 0 || moveUp.isPending}
                    onClick={() => moveUp.mutate({ at, id: rule.id })}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => onEdit(rule)}>
                    Edit
                  </Button>
                </ItemActions>
              )}
            </Item>
          ))}
        </DividedList>
      )}
    </section>
  )
}

/** The levels one after the other, ending in "Approved". */
function LevelRow({
  steps,
  describeWho,
}: {
  steps: ApprovalStep[]
  describeWho: (step: ApprovalStep) => string
}) {
  return (
    <ol className="mt-2 flex flex-wrap items-center gap-2 text-sm">
      {steps.map((step, index) => (
        <li key={index} className="flex items-center gap-2">
          <div className="rounded-lg border px-3 py-2">
            <span className="block text-muted-foreground">
              Level {index + 1}
              {step.timeLimit && `, ${describeMinutes(step.timeLimit.minutes)}`}
            </span>
            <span className="block font-medium first-letter:uppercase">
              {describeWho(step)}
            </span>
            {step.note && (
              <span className="block max-w-60 text-muted-foreground">{step.note}</span>
            )}
          </div>
          <ArrowRightIcon className="size-4 text-muted-foreground" aria-hidden />
        </li>
      ))}
      <li className="flex items-center gap-1.5 rounded-lg bg-primary/10 px-3 py-2 font-medium text-primary">
        <CheckIcon className="size-4" aria-hidden /> Approved
      </li>
    </ol>
  )
}
