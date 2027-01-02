"use client"

import { PrinterIcon } from "lucide-react"
import Link from "next/link"
import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { LoadError } from "@/components/common/load-error"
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
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  DocumentDocument,
  DocumentSettingsDocument,
  type DocumentQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { formatDate } from "@/shared/dates"
import { formatMoney, formatQuantity } from "@/shared/money"
import { PAY_MODE_LABELS, WALK_IN, type PayMode } from "@/shared/trade/counter"
import { DOCUMENT_KINDS } from "@/shared/trade/document-kinds"

export type ReceiptFacts = {
  documentId: string
  mode: PayMode
  payable: number
  given: number | null
}

/** What the customer gets: a small receipt that is a full tax invoice. */
export function ReceiptDialog({
  facts,
  isNew = false,
  onClose,
}: {
  facts: ReceiptFacts
  /** Right after the sale, when somebody still waits for their change. */
  isNew?: boolean
  onClose: () => void
}) {
  const { settings, basePath } = useWorkspace()
  const { at } = settings
  const [printing, setPrinting] = useState(false)
  const query = useApi(DocumentDocument, { at, id: facts.documentId })
  const thanks = useApi(DocumentSettingsDocument, { at }).data?.documentSettings.thanks
  const paper = query.data?.document
  const change = facts.given === null ? 0 : facts.given - facts.payable
  const receipt = paper && <Receipt paper={paper} facts={facts} thanks={thanks ?? ""} />

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className={isNew && change > 0 ? "text-2xl" : ""}>
            {isNew
              ? change > 0
                ? `Give back ${formatMoney(change)}`
                : "Sold"
              : `Receipt ${paper?.number ?? ""}`}
          </DialogTitle>
          <DialogDescription>
            {formatMoney(facts.payable)} by {PAY_MODE_LABELS[facts.mode]}
          </DialogDescription>
        </DialogHeader>
        {query.isPending && <Skeleton className="h-64" />}
        {query.isError && (
          <LoadError error={query.error} onRetry={() => query.refetch()} />
        )}
        {receipt && (
          <div className="rounded-lg border bg-white p-4 text-black">{receipt}</div>
        )}
        <DialogFooter>
          <Button variant="ghost" asChild>
            <Link href={`${basePath}${DOCUMENT_KINDS.invoice.path}/${facts.documentId}`}>
              Open invoice
            </Link>
          </Button>
          <Button variant="outline" disabled={!paper} onClick={() => setPrinting(true)}>
            <PrinterIcon /> Print
          </Button>
          {isNew && (
            <Button autoFocus onClick={onClose}>
              Next customer
            </Button>
          )}
        </DialogFooter>
        {printing && receipt && (
          <Printed onDone={() => setPrinting(false)}>{receipt}</Printed>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Stands beside the app while it is printed, and globals.css hides the app meanwhile. */
function Printed({
  children,
  onDone,
}: {
  children: React.ReactNode
  onDone: () => void
}) {
  useEffect(() => {
    document.body.dataset.printing = "sheet"
    window.addEventListener("afterprint", onDone, { once: true })
    // One frame later, so that the receipt is on the page before it is printed.
    const frame = requestAnimationFrame(() => window.print())
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("afterprint", onDone)
      delete document.body.dataset.printing
    }
  }, [onDone])
  return createPortal(
    <div
      className="hidden w-[72mm] bg-white text-black print:block"
      data-print-sheet="receipt"
    >
      {children}
    </div>,
    document.body
  )
}

function Receipt({
  paper,
  facts,
  thanks,
}: {
  paper: DocumentQuery["document"]
  facts: ReceiptFacts
  thanks: string
}) {
  const { seller, buyer } = paper
  const hasTax = paper.cgst + paper.sgst + paper.igst > 0
  const rounding = facts.payable - paper.total
  const row = (label: string, amount: number, isBold = false) => (
    <div className={`flex justify-between gap-4 ${isBold ? "text-sm font-bold" : ""}`}>
      <span>{label}</span>
      <span>{formatMoney(amount)}</span>
    </div>
  )
  return (
    <div className="flex flex-col gap-2 text-xs leading-snug" data-testid="receipt">
      <div className="text-center">
        <p className="text-sm font-bold">{seller?.name}</p>
        <p>{seller?.address}</p>
        {seller?.gstin && <p>GSTIN {seller.gstin}</p>}
        <p className="mt-1 font-semibold">{seller?.gstin ? "Tax invoice" : "Bill"}</p>
      </div>
      <div className="flex justify-between gap-4">
        <span>{paper.number}</span>
        <span>{formatDate(paper.date)}</span>
      </div>
      {buyer && buyer.name !== WALK_IN && (
        <p>For {[buyer.name, buyer.gstin].filter(Boolean).join(", ")}</p>
      )}
      <ul className="flex flex-col gap-1 border-y border-dashed border-black py-2">
        {paper.lines.map((line) => (
          <li key={line.id}>
            <div className="flex justify-between gap-4">
              <span>{line.description}</span>
              <span>{formatMoney(line.taxable)}</span>
            </div>
            <p className="text-[10px]">
              {formatQuantity(line.quantity)} {line.unit} x {formatMoney(line.rate)}
              {line.discount > 0 && `, less ${line.discount / 100}%`}, HSN {line.hsn}
              {hasTax && `, GST ${line.gstRate / 100}%`}
            </p>
            {line.moved && <p className="text-[10px]">Batch {line.moved}</p>}
          </li>
        ))}
      </ul>
      {hasTax && (
        <div>
          {row("Before GST", paper.taxable)}
          {row("CGST", paper.cgst)}
          {row("SGST", paper.sgst)}
          {paper.igst > 0 && row("IGST", paper.igst)}
        </div>
      )}
      {rounding !== 0 && (
        <div>
          {row("Invoice total", paper.total)}
          {row("Rounded", rounding)}
        </div>
      )}
      {row("To pay", facts.payable, true)}
      {facts.given !== null && (
        <div>
          {row("Cash given", facts.given)}
          {row("Given back", facts.given - facts.payable)}
        </div>
      )}
      {facts.given === null && <p>Paid by {PAY_MODE_LABELS[facts.mode]}</p>}
      {thanks && <p className="text-center">{thanks}</p>}
    </div>
  )
}
