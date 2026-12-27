"use client"

import { useState } from "react"
import { TriangleAlertIcon } from "lucide-react"
import { ConfirmButton } from "@/components/common/confirm-button"
import { DividedList } from "@/components/common/divided-list"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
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
  ClosePayComponentDocument,
  PaySetupDocument,
  type PaySetupQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate, todayInIndia } from "@/shared/dates"
import { RULE_KINDS } from "@/shared/payroll/rules.schema"
import { ComponentDialog } from "./component-dialog"
import { GeneralForm } from "./general-form"
import { describeRule } from "./rule-text"
import { RuleDialog } from "./rule-dialog"

type Setup = PaySetupQuery["paySetup"]
export type Component = Setup["components"][number]
export type Rule = Setup["rules"][number]
type Open = { component: Component | null } | { rule: NewRule } | null

/** Without a place, the form asks for one. */
export type NewRule = Pick<Rule, "kind" | "place" | "values">
const NEW_PLACE: NewRule = {
  kind: "pt",
  place: "",
  values: { period: "half", slabs: [{ above: 0, amount: 0 }] },
}

export function PayrollSettings() {
  const { settings, canEverywhere } = useWorkspace()
  const allowed = canEverywhere("paySetup.edit")
  const query = useApi(PaySetupDocument, { at: settings.at }, { enabled: allowed })
  const [open, setOpen] = useState<Open>(null)
  if (!allowed) return <NoAccess what="payroll settings" />
  if (query.isPending) return <Skeleton className="h-96 max-w-3xl" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const setup = query.data.paySetup
  const close = () => setOpen(null)
  return (
    <div className="flex max-w-3xl flex-col gap-10">
      <PageHeader title="Payroll" description="It counts from the next payroll" />
      <Alert>
        <TriangleAlertIcon className="text-due" />
        <AlertTitle>Have the rates checked before the first payroll</AlertTitle>
        <AlertDescription>
          They come from public guides and not from the government itself. An accountant
          should compare them with the notifications for your states.
        </AlertDescription>
      </Alert>
      <GeneralForm settings={setup.settings ?? null} rules={setup.rules} />
      <Components
        components={setup.components}
        onOpen={(component) => setOpen({ component })}
      />
      <Rules rules={setup.rules} onOpen={(rule) => setOpen({ rule })} />
      {open && "component" in open && (
        <ComponentDialog component={open.component} onClose={close} />
      )}
      {open && "rule" in open && <RuleDialog rule={open.rule} onClose={close} />}
    </div>
  )
}

function Components({
  components,
  onOpen,
}: {
  components: Component[]
  onOpen: (component: Component | null) => void
}) {
  const { at } = useWorkspace().settings
  const remove = useChange(ClosePayComponentDocument, "No longer offered")
  return (
    <section>
      <div className="mb-3 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Parts of a salary</h2>
          <p className="text-sm text-muted-foreground">
            Wages count for PF and ESI. Of the other parts, only what is more than half of
            the salary counts too.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => onOpen(null)}>
          Add part
        </Button>
      </div>
      <DividedList>
        {components.map((component) => (
          <Item key={component.id} className="px-1 py-3">
            <ItemContent>
              <ItemTitle>{component.name}</ItemTitle>
              <ItemDescription>
                {component.isWage ? "Counts as wages" : "Does not count as wages"}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <ConfirmButton
                label="Remove"
                title={`Stop offering ${component.name}?`}
                description="Salaries that have it keep it."
                confirmLabel="Remove"
                disabled={remove.isPending}
                onConfirm={() => remove.mutate({ at, id: component.id })}
              />
              <Button variant="ghost" size="sm" onClick={() => onOpen(component)}>
                Edit
              </Button>
            </ItemActions>
          </Item>
        ))}
      </DividedList>
    </section>
  )
}

/** Only the newest rates of each kind and place, with those that begin later. */
function Rules({ rules, onOpen }: { rules: Rule[]; onOpen: (rule: NewRule) => void }) {
  const today = todayInIndia()
  const shown = rules.filter(
    (rule, index) =>
      rule.startsOn > today ||
      index ===
        rules.findIndex(
          (other) =>
            other.kind === rule.kind &&
            other.place === rule.place &&
            other.startsOn <= today
        )
  )
  return (
    <section>
      <div className="mb-3 flex items-end justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Rates set by law</h2>
          <p className="text-sm text-muted-foreground">
            When a rate changes, enter the new one with its first day. Finished payrolls
            keep the rates they used.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => onOpen(NEW_PLACE)}>
          Add place
        </Button>
      </div>
      <DividedList>
        {shown.map((rule) => (
          <Item key={rule.id} className="px-1 py-3">
            <ItemContent className="min-w-0">
              <ItemTitle>
                {rule.kind === "pt"
                  ? `${RULE_KINDS.pt}: ${rule.place}`
                  : RULE_KINDS[rule.kind]}
              </ItemTitle>
              <ItemDescription className="line-clamp-none">
                {describeRule(rule)} Since {formatDate(rule.startsOn)}.
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button variant="ghost" size="sm" onClick={() => onOpen(rule)}>
                Change
              </Button>
            </ItemActions>
          </Item>
        ))}
      </DividedList>
    </section>
  )
}
