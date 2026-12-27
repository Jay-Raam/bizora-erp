"use client"

import { useState } from "react"
import { ArrowUpIcon, PlusIcon } from "lucide-react"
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
} from "@/shared/approvals/approval.schema"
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
  const { describeWhen, describeSteps } = useRuleText()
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
            <Item key={rule.id} className="px-1 py-3">
              <ItemContent className="min-w-0">
                <ItemTitle>
                  {index + 1}. {rule.name}
                  {!rule.active && <Badge variant="outline">Off</Badge>}
                </ItemTitle>
                <ItemDescription className="line-clamp-none">
                  {describeWhen(rule.conditions)}: {describeSteps(rule.steps)}
                </ItemDescription>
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
