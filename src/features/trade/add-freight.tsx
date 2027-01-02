"use client"

import Link from "next/link"
import { useState } from "react"
import { LoadError } from "@/components/common/load-error"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Choice } from "@/features/settings/choice"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  AddExtraCostDocument,
  CostChoicesDocument,
  type CostChoicesQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate, todayInIndia } from "@/shared/dates"
import { formatMoney, parseRupees, toRupeesText } from "@/shared/money"
import { extraCostSchema, type Spread } from "@/shared/trade/extra-cost"
import type { TradeDocument } from "./document-page"

type Cost = CostChoicesQuery["costChoices"][number]

/** Puts transport or customs into what the goods of this bill cost. */
export function AddFreight({ document }: { document: TradeDocument }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Add freight
      </Button>
      {open && <FreightDialog document={document} onClose={() => setOpen(false)} />}
    </>
  )
}

function FreightDialog({
  document,
  onClose,
}: {
  document: TradeDocument
  onClose: () => void
}) {
  const { settings, basePath } = useWorkspace()
  const query = useApi(CostChoicesDocument, {
    at: settings.at,
    documentId: document.id,
  })
  const costs = query.data?.costChoices
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Freight in the cost of goods</DialogTitle>
          <DialogDescription>
            Transport or customs that you entered before moves from your expenses to the
            goods of {document.number}.
          </DialogDescription>
        </DialogHeader>
        {query.isPending && <Skeleton className="h-48" />}
        {query.isError && (
          <LoadError error={query.error} onRetry={() => query.refetch()} />
        )}
        {costs?.length === 0 && (
          <p className="text-sm">
            There is no transport to add yet. First{" "}
            <Link
              href={`${basePath}/purchases/bills/new`}
              className="font-medium underline underline-offset-4"
            >
              enter the transporter&apos;s bill
            </Link>{" "}
            with &ldquo;Add another cost&rdquo; and the account Transport. Did you pay in
            cash?{" "}
            <Link
              href={`${basePath}/purchases/expenses`}
              className="font-medium underline underline-offset-4"
            >
              Record an expense
            </Link>{" "}
            instead.
          </p>
        )}
        {costs && costs.length > 0 && (
          <FreightForm document={document} costs={costs} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  )
}

const keyOf = (cost: Cost) => `${cost.source} ${cost.id}`

function FreightForm({
  document,
  costs,
  onClose,
}: {
  document: TradeDocument
  costs: Cost[]
  onClose: () => void
}) {
  const { settings } = useWorkspace()
  const add = useChange(AddExtraCostDocument, "Added to the cost of the goods")
  const [key, setKey] = useState(keyOf(costs[0]))
  const cost = costs.find((one) => keyOf(one) === key) ?? costs[0]
  const [amount, setAmount] = useState(toRupeesText(costs[0].left))
  const [by, setBy] = useState<Spread>("value")
  const [date, setDate] = useState(todayInIndia)
  const [problem, setProblem] = useState<{ field: string; message: string } | null>(null)
  const problemOf = (field: string) =>
    problem?.field === field && <FieldError>{problem.message}</FieldError>

  const save = () => {
    const checked = extraCostSchema.safeParse({
      source: cost.source,
      sourceId: cost.id,
      amount: parseRupees(amount) ?? Number.NaN,
      by,
      date,
    })
    if (!checked.success) {
      const [{ path, message }] = checked.error.issues
      return setProblem({ field: String(path[0]), message })
    }
    if (checked.data.amount > cost.left)
      return setProblem({
        field: "amount",
        message: `Only ${formatMoney(cost.left)} of it is left.`,
      })
    add.mutate(
      { at: settings.at, documentId: document.id, values: checked.data },
      { onSuccess: onClose }
    )
  }

  return (
    <>
      <div className="grid gap-4">
        <Field>
          <FieldLabel>Which cost</FieldLabel>
          <Choice
            label="Which cost"
            value={keyOf(cost)}
            onChange={(next) => {
              const picked = costs.find((one) => keyOf(one) === next)!
              setKey(next)
              setAmount(toRupeesText(picked.left))
              setProblem(null)
            }}
            options={costs.map((one) => ({
              value: keyOf(one),
              label: `${one.account}, ${one.name}: ${formatMoney(one.left)}`,
            }))}
          />
          <FieldDescription>
            {[cost.number, formatDate(cost.date)].filter(Boolean).join(", ")}
          </FieldDescription>
        </Field>
        <Field data-invalid={problem?.field === "amount"}>
          <FieldLabel htmlFor="freight-amount">Amount for these goods (₹)</FieldLabel>
          <Input
            id="freight-amount"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            aria-invalid={problem?.field === "amount"}
            onChange={(event) => {
              setAmount(event.target.value)
              setProblem(null)
            }}
          />
          <FieldDescription>
            Less, if the same lorry brought goods of another bill too.
          </FieldDescription>
          {problemOf("amount")}
        </Field>
        <Field>
          <FieldLabel>Share it out</FieldLabel>
          <Choice
            label="Share it out"
            value={by}
            onChange={(next) => setBy(next as Spread)}
            options={[
              { value: "value", label: "By what the goods cost" },
              { value: "quantity", label: "By quantity" },
            ]}
          />
        </Field>
        <Field data-invalid={problem?.field === "date"}>
          <FieldLabel htmlFor="freight-date">Date</FieldLabel>
          <Input
            id="freight-date"
            type="date"
            value={date}
            onChange={(event) => {
              setDate(event.target.value)
              setProblem(null)
            }}
          />
          {problemOf("date")}
        </Field>
      </div>
      <DialogFooter>
        <SubmitButton type="button" size="default" pending={add.isPending} onClick={save}>
          Add to the cost
        </SubmitButton>
      </DialogFooter>
    </>
  )
}
