"use client"

import { Trash2Icon } from "lucide-react"
import { useState } from "react"
import { BackLink } from "@/components/common/back-link"
import { ConfirmButton } from "@/components/common/confirm-button"
import { Facts } from "@/components/common/facts"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { SubmitButton } from "@/components/common/submit-button"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { RecordHistory } from "@/features/history/record-history"
import { ItemSelect, type ItemRow } from "@/features/stock/item-select"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  PriceListDocument,
  SetListRateDocument,
  SetPriceListClosedDocument,
  type PriceListQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatMoney, parseRupees } from "@/shared/money"
import { describeChange, rateOnList } from "@/shared/trade/price-list.schema"
import { PriceListDialog } from "./price-list-dialog"

type List = PriceListQuery["priceList"]

export function PriceListPage({ id }: { id: string }) {
  const { settings, basePath, can } = useWorkspace()
  const allowed = can("item.view")
  const query = useApi(PriceListDocument, { at: settings.at, id }, { enabled: allowed })
  if (!allowed) return <NoAccess what="price lists" />
  if (query.isPending) return <Skeleton className="h-96" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const list = query.data.priceList

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <div>
        <BackLink href={`${basePath}/stock/price-lists`}>Price lists</BackLink>
        <PageHeader
          title={list.name}
          description="New invoices start with these rates. You can still type another."
        >
          {list.closed && <Badge variant="secondary">Closed</Badge>}
        </PageHeader>
      </div>
      {list.mayChange && <Actions list={list} />}
      <Facts
        facts={[
          { label: "All items", value: describeChange(list.change) },
          { label: "Customers", value: list.customers },
        ]}
      />
      <Rates list={list} />
      <RecordHistory entityType="priceList" entityId={list.id} />
    </div>
  )
}

function Actions({ list }: { list: List }) {
  const { settings } = useWorkspace()
  const [editing, setEditing] = useState(false)
  const setClosed = useChange(
    SetPriceListClosedDocument,
    list.closed ? "Back in use" : "Closed"
  )
  const change = (closed: boolean) =>
    setClosed.mutate({ at: settings.at, id: list.id, closed })
  return (
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => setEditing(true)}>Edit</Button>
      {list.closed ? (
        <Button variant="outline" onClick={() => change(false)}>
          Use again
        </Button>
      ) : (
        <ConfirmButton
          size="default"
          label="Close"
          title={`Close ${list.name}?`}
          description="Its customers pay the normal rates from now on. Everything already written stays."
          confirmLabel="Close price list"
          onConfirm={() => change(true)}
        />
      )}
      {editing && <PriceListDialog list={list} onClose={() => setEditing(false)} />}
    </div>
  )
}

function Rates({ list }: { list: List }) {
  const { settings } = useWorkspace()
  const remove = useChange(SetListRateDocument, "Rate taken away")
  return (
    <section>
      <h2 className="text-lg font-semibold tracking-tight">
        Items with a rate of their own
      </h2>
      <p className="mb-3 text-sm text-muted-foreground">
        These do not follow the percentage.
      </p>
      {list.rates.length > 0 && (
        <ul className="divide-y border-y">
          {list.rates.map((item) => (
            <li key={item.itemId} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{item.name}</p>
                <p className="text-sm text-muted-foreground">
                  Normally {formatMoney(item.normal)}
                </p>
              </div>
              <p className="text-sm font-semibold">
                {formatMoney(item.rate)}
                <span className="font-normal text-muted-foreground"> / {item.unit}</span>
              </p>
              {list.mayChange && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Take away the rate of ${item.name}`}
                  disabled={remove.isPending}
                  onClick={() =>
                    remove.mutate({
                      at: settings.at,
                      id: list.id,
                      itemId: item.itemId,
                      rate: null,
                    })
                  }
                >
                  <Trash2Icon />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {list.mayChange && <AddRate list={list} />}
    </section>
  )
}

/** Sets the rate of one item. An item that has one already gets the new one. */
function AddRate({ list }: { list: List }) {
  const { settings, branch } = useWorkspace()
  const [item, setItem] = useState<ItemRow | null>(null)
  const [typed, setTyped] = useState("")
  const [problem, setProblem] = useState("")
  const save = useChange(SetListRateDocument, "Rate saved")

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const rate = typed.trim() === "" ? null : parseRupees(typed)
    if (!item) return setProblem("Choose an item.")
    if (rate === null) return setProblem("Enter a rate, such as 1500.50.")
    setProblem("")
    save.mutate(
      { at: settings.at, id: list.id, itemId: item.id, rate },
      {
        onSuccess: () => {
          setItem(null)
          setTyped("")
        },
      }
    )
  }

  return (
    <form noValidate onSubmit={submit} className="mt-4 flex flex-col gap-3">
      <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,1fr)_9rem_auto]">
        <Field>
          <FieldLabel htmlFor="rate-item">Item</FieldLabel>
          <ItemSelect
            id="rate-item"
            branchSlug={branch?.slug ?? null}
            value={item}
            onChange={setItem}
            invalid={problem !== "" && !item}
          />
          {item && (
            <p className="text-xs text-muted-foreground">
              Normally {formatMoney(item.saleRate)}, with this list{" "}
              {formatMoney(rateOnList(item.saleRate, list.change, null))}
            </p>
          )}
        </Field>
        <Field>
          <FieldLabel htmlFor="rate-amount">Rate in rupees</FieldLabel>
          <Input
            id="rate-amount"
            inputMode="decimal"
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </Field>
        <SubmitButton size="default" className="sm:mt-6.5" pending={save.isPending}>
          Save rate
        </SubmitButton>
      </div>
      {problem && <FieldError>{problem}</FieldError>}
    </form>
  )
}
