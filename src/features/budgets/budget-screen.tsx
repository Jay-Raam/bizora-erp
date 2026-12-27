"use client"

import Link from "next/link"
import { useState } from "react"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  BudgetDocument,
  SaveBudgetDocument,
  type BudgetQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { todayInIndia } from "@/shared/dates"
import { parseRupees, toRupeesText } from "@/shared/money"

type Line = BudgetQuery["budget"][number]

export function BudgetScreen() {
  const { basePath, branch, openBranches, settings, can } = useWorkspace()
  const branches = openBranches.filter((entry) => settings.can("budget.view", entry.slug))
  const [picked, setBranchId] = useState(branch?.id ?? "")
  const branchId = picked || branches[0]?.id || ""
  const [month, setMonth] = useState(() => todayInIndia().slice(0, 7))
  const chosen = branches.find((entry) => entry.id === branchId)
  const at = { ...settings.at, branch: chosen?.slug ?? null }
  const query = useApi(
    BudgetDocument,
    { at, branchId, month },
    { enabled: Boolean(chosen) && month !== "" }
  )
  if (!can("budget.view") || branches.length === 0) return <NoAccess what="budgets" />

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        title="Budgets"
        description="What you mean to earn and spend each month."
      >
        {can("financeReport.view") && (
          <Button variant="outline" asChild>
            <Link href={`${basePath}/reports/budget`}>Budget against actual</Link>
          </Button>
        )}
      </PageHeader>
      <div className="grid gap-5 sm:grid-cols-2">
        {(!branch || branches.length > 1) && (
          <Field>
            <FieldLabel htmlFor="budget-branch">Branch</FieldLabel>
            <NativeSelect
              id="budget-branch"
              className="w-full"
              value={branchId}
              onChange={(event) => setBranchId(event.target.value)}
            >
              {branches.map((entry) => (
                <NativeSelectOption key={entry.id} value={entry.id}>
                  {entry.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="budget-month">Month</FieldLabel>
          <Input
            id="budget-month"
            type="month"
            value={month}
            onChange={(event) => setMonth(event.target.value)}
          />
        </Field>
      </div>
      {query.isPending && <Skeleton className="h-80" />}
      {query.isError && <LoadError error={query.error} onRetry={() => query.refetch()} />}
      {query.data && chosen && (
        <Lines
          // Fresh boxes for another branch or month.
          key={`${branchId}-${month}-${query.dataUpdatedAt}`}
          lines={query.data.budget}
          place={{ at, branchId, month }}
          mayChange={settings.can("budget.edit", chosen.slug)}
        />
      )}
    </div>
  )
}

function Lines({
  lines,
  place,
  mayChange,
}: {
  lines: Line[]
  place: { at: { organisation: string }; branchId: string; month: string }
  mayChange: boolean
}) {
  const [typed, setTyped] = useState<Record<string, string>>(() =>
    Object.fromEntries(lines.map((line) => [line.accountId, toRupeesText(line.amount)]))
  )
  const [restOfYear, setRestOfYear] = useState(false)
  const [problem, setProblem] = useState("")
  const save = useChange(SaveBudgetDocument, "Budget saved")

  const submit = () => {
    const amounts = []
    for (const line of lines) {
      const text = (typed[line.accountId] ?? "").trim()
      const amount = text === "" ? 0 : parseRupees(text)
      if (amount === null) return setProblem(`${line.name}: enter an amount.`)
      // Unchanged boxes are left alone, unless they are copied to later months.
      if (amount !== line.amount || (restOfYear && amount > 0))
        amounts.push({ accountId: line.accountId, amount })
    }
    setProblem("")
    save.mutate({ ...place, lines: amounts, restOfYear })
  }

  const section = (type: string, title: string) => (
    <section>
      <h2 className="mb-1 text-lg font-semibold tracking-tight">{title}</h2>
      <ul className="flex flex-col divide-y border-y">
        {lines
          .filter((line) => line.type === type)
          .map((line) => (
            <li
              key={line.accountId}
              className="flex items-center justify-between gap-3 py-2"
            >
              <label htmlFor={`budget-${line.accountId}`} className="text-sm">
                {line.name}
              </label>
              <Input
                id={`budget-${line.accountId}`}
                inputMode="decimal"
                autoComplete="off"
                placeholder="0"
                className="w-36 text-right"
                disabled={!mayChange}
                value={typed[line.accountId] ?? ""}
                onChange={(event) =>
                  setTyped({ ...typed, [line.accountId]: event.target.value })
                }
              />
            </li>
          ))}
      </ul>
    </section>
  )

  return (
    <div className="flex flex-col gap-6">
      {section("income", "Income")}
      {section("expense", "Expenses")}
      {mayChange && (
        <div className="flex flex-col gap-3">
          <Field orientation="horizontal">
            <Checkbox
              id="budget-rest"
              checked={restOfYear}
              onCheckedChange={(checked) => setRestOfYear(checked === true)}
            />
            <FieldLabel htmlFor="budget-rest">
              Use these for the rest of the financial year too
            </FieldLabel>
          </Field>
          {problem && <p className="text-sm text-destructive">{problem}</p>}
          <SubmitButton
            type="button"
            size="default"
            className="self-start"
            pending={save.isPending}
            disabled={save.isPending}
            onClick={submit}
          >
            Save budget
          </SubmitButton>
        </div>
      )}
    </div>
  )
}
