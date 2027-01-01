"use client"

import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useWorkspace } from "@/features/workspace/workspace-context"
import { BatchesDocument, ItemsDocument } from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { formatDayMonth, todayInIndia } from "@/shared/dates"
import { formatQuantity } from "@/shared/money"
import { isExpired } from "@/shared/trade/batch"
import type { ItemRow } from "./item-select"

type Problem = { message?: string } | undefined

/** For goods that come in: the number on the box, and when they go bad. */
export function TypedBatch({
  id,
  batch,
  expiresOn,
  onBatch,
  onExpiresOn,
  problem,
}: {
  id: string
  batch: string
  expiresOn: string
  onBatch: (batch: string) => void
  onExpiresOn: (day: string) => void
  problem?: { batch?: Problem; expiresOn?: Problem }
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field data-invalid={!!problem?.batch}>
        <FieldLabel htmlFor={`batch-${id}`}>Batch number</FieldLabel>
        <Input
          id={`batch-${id}`}
          autoComplete="off"
          value={batch}
          onChange={(event) => onBatch(event.target.value)}
        />
        <FieldError errors={[problem?.batch]} />
      </Field>
      <Field data-invalid={!!problem?.expiresOn}>
        <FieldLabel htmlFor={`expires-${id}`}>Expires on</FieldLabel>
        <Input
          id={`expires-${id}`}
          type="date"
          value={expiresOn}
          onChange={(event) => onExpiresOn(event.target.value)}
        />
        <FieldError errors={[problem?.expiresOn]} />
      </Field>
    </div>
  )
}

const FIRST = "first to expire"

/** For goods that leave: the batch to take. Most people leave it as it is. */
export function PickedBatch({
  id,
  itemId,
  branchSlug,
  value,
  onChange,
  onlyFresh = false,
}: {
  id: string
  itemId: string
  branchSlug: string | null
  value: string
  onChange: (batch: string) => void
  /** Expired goods can be thrown away, but not sold. */
  onlyFresh?: boolean
}) {
  const { settings } = useWorkspace()
  const { data } = useApi(BatchesDocument, {
    at: { ...settings.at, branch: branchSlug },
    itemId,
    first: 100,
  })
  const today = todayInIndia()
  const rows = (data?.batches.rows ?? []).filter(
    (row) => !onlyFresh || !isExpired(row.expiresOn, today)
  )
  // One that was chosen stays visible, even when it is empty by now.
  const isMissing = value !== "" && !rows.some((row) => row.number === value)
  return (
    <Field>
      <FieldLabel htmlFor={`batch-${id}`}>Batch</FieldLabel>
      <Select
        value={value || FIRST}
        onValueChange={(picked) => onChange(picked === FIRST ? "" : picked)}
      >
        <SelectTrigger id={`batch-${id}`} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={FIRST}>What expires first</SelectItem>
          {isMissing && <SelectItem value={value}>{value}</SelectItem>}
          {rows.map((row) => (
            <SelectItem key={row.id} value={row.number}>
              {row.number}: {formatQuantity(row.stock)} {row.unit}
              {row.expiresOn &&
                `, ${isExpired(row.expiresOn, today) ? "expired" : "until"} ${formatDayMonth(row.expiresOn)} ${row.expiresOn.slice(0, 4)}`}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

/** Which of the items on a stock paper have batches. */
export function useItemsWithBatches(
  lines: { item: { id: string } | null }[],
  branchSlug: string | null
): Map<string, ItemRow> {
  const { settings } = useWorkspace()
  const ids = [...new Set(lines.flatMap((line) => line.item?.id ?? []))].sort()
  const { data } = useApi(
    ItemsDocument,
    {
      at: { ...settings.at, branch: branchSlug },
      on: todayInIndia(),
      ids,
      first: 100,
    },
    { enabled: ids.length > 0, keepPrevious: true }
  )
  return new Map(
    (data?.items.rows ?? [])
      .filter((item) => item.tracksBatches)
      .map((item) => [item.id, item])
  )
}
