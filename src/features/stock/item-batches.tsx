"use client"

import { PencilIcon } from "lucide-react"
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
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  BatchesDocument,
  ChangeBatchDocument,
  type BatchesQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatQuantity, sum } from "@/shared/money"
import { batchSchema } from "@/shared/trade/batch"
import { TypedBatch } from "./batch-fields"
import { Expiry } from "./batch-list"

type Row = BatchesQuery["batches"]["rows"][number]

/** The batches of one item that are on the shelf, and what is there without one. */
export function ItemBatches({
  itemId,
  stock,
  unit,
}: {
  itemId: string
  stock: number
  unit: string
}) {
  const { at, can } = useWorkspace()
  const [editing, setEditing] = useState<Row | null>(null)
  const query = useApi(BatchesDocument, { at, itemId, first: 100 })
  if (query.isPending) return <Skeleton className="h-32" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const { rows, total } = query.data.batches
  const loose = stock - sum(rows.map((row) => row.stock))
  if (rows.length === 0 && loose <= 0) return null
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">Batches</h2>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Batch</TableHead>
            <TableHead>Expires on</TableHead>
            <TableHead className="text-right">Stock</TableHead>
            <TableHead className="w-10" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id} className="hover:bg-transparent">
              <TableCell className="font-medium">{row.number}</TableCell>
              <TableCell>
                <Expiry expiresOn={row.expiresOn} />
              </TableCell>
              <TableCell className="text-right">
                {formatQuantity(row.stock)} {unit}
              </TableCell>
              <TableCell className="text-right">
                {can("item.edit") && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Correct batch ${row.number}`}
                    onClick={() => setEditing(row)}
                  >
                    <PencilIcon />
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
          {loose > 0 && total <= rows.length && (
            <TableRow className="hover:bg-transparent">
              <TableCell className="text-muted-foreground">Without a batch</TableCell>
              <TableCell />
              <TableCell className="text-right">
                {formatQuantity(loose)} {unit}
              </TableCell>
              <TableCell />
            </TableRow>
          )}
        </TableBody>
      </Table>
      {editing && <BatchDialog batch={editing} onClose={() => setEditing(null)} />}
    </section>
  )
}

function BatchDialog({ batch, onClose }: { batch: Row; onClose: () => void }) {
  const { settings } = useWorkspace()
  const [number, setNumber] = useState(batch.number)
  const [expiresOn, setExpiresOn] = useState(batch.expiresOn ?? "")
  const [problem, setProblem] = useState("")
  const change = useChange(ChangeBatchDocument, "Batch corrected")
  const save = () => {
    const checked = batchSchema.safeParse({ number, expiresOn: expiresOn || null })
    if (!checked.success) return setProblem(checked.error.issues[0].message)
    change.mutate(
      { at: settings.at, id: batch.id, ...checked.data },
      { onSuccess: onClose }
    )
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Correct batch {batch.number}</DialogTitle>
          <DialogDescription>
            For a number or a date that was typed wrong. Papers already issued keep what
            they say.
          </DialogDescription>
        </DialogHeader>
        <TypedBatch
          id="correct"
          batch={number}
          expiresOn={expiresOn}
          onBatch={(typed) => {
            setNumber(typed)
            setProblem("")
          }}
          onExpiresOn={setExpiresOn}
          problem={{ batch: problem ? { message: problem } : undefined }}
        />
        <DialogFooter>
          <SubmitButton
            type="button"
            size="default"
            pending={change.isPending}
            onClick={save}
          >
            Save
          </SubmitButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
