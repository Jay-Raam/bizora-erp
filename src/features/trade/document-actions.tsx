"use client"

import { useState } from "react"
import Link from "next/link"
import { useMutation } from "@tanstack/react-query"
import { FileDownIcon, PencilIcon, SendIcon } from "lucide-react"
import { toast } from "sonner"
import { ConfirmButton } from "@/components/common/confirm-button"
import { SubmitButton } from "@/components/common/submit-button"
import { Button } from "@/components/ui/button"
import { ApprovalAhead, useApprovalPreview } from "@/features/approvals/record-approval"
import { isApprovalKind } from "@/shared/approvals/approval.schema"
import { EinvoiceButton } from "@/features/einvoice/einvoice-button"
import { ExportDialog } from "@/features/papers/export-dialog"
import { Repeat } from "@/features/recurring/repeat"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  CancelDocumentDocument,
  CloseDocumentDocument,
  ConvertDocumentDocument,
  DiscardDocumentDocument,
  SubmitDocumentDocument,
  WithdrawDocumentDocument,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { useChange, useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { rightFor, type Action, type Permission } from "@/shared/permissions"
import {
  DOCUMENT_KINDS,
  isNote,
  type DocumentKind,
  movesGoods,
} from "@/shared/trade/document-kinds"
import { RemindButton } from "./document-extras"
import type { TradeDocument } from "./document-page"
import { PAYMENTS } from "./kinds"
import { hasParts } from "@/shared/trade/order-parts"
import { AddFreight } from "./add-freight"
import { NoteDialog } from "./note-dialog"
import { WithoutMoney } from "./without-money"

/** The note that takes back part of these. */
const NOTE_OF: Partial<Record<DocumentKind, DocumentKind>> = {
  invoice: "creditNote",
  bill: "debitNote",
}

/** What this person can do with the document now. */
export function DocumentActions({ document }: { document: TradeDocument }) {
  const { settings, branches, basePath } = useWorkspace()
  const [exporting, setExporting] = useState<"save" | "send" | null>(null)
  const { side } = DOCUMENT_KINDS[document.kind]
  const slug = branches.find((branch) => branch.id === document.branchId)?.slug
  const may = (doing: Action) => {
    const right = rightFor(document.kind, doing)
    return slug !== undefined && right !== undefined && settings.can(right, slug)
  }
  const mayPay = slug !== undefined && settings.can(`${PAYMENTS[side].page}.add`, slug)
  const note = NOTE_OF[document.kind]
  const following: readonly DocumentKind[] = DOCUMENT_KINDS[document.kind].becomes
  // What this person may make from it.
  const goesTo = (note ? [note] : following).filter(
    (kind) => slug !== undefined && settings.can(`${kind}.add` as Permission, slug)
  )

  // A bill is our copy of the vendor's own paper, so it is not sent back.
  const maySend =
    document.kind !== "bill" &&
    document.kind !== "goodsReceipt" &&
    (document.status === "open" || document.status === "closed") &&
    may("add")

  return (
    <div className="flex flex-wrap gap-2">
      {document.status === "draft" && <DraftActions document={document} may={may} />}
      {document.status === "approval" && may("add") && <TakeBack document={document} />}
      {document.changeWaiting ? (
        <>
          <p className="w-full text-sm font-medium text-due">
            A change is waiting for approval. Until then this stays as it is.
          </p>
          {may("add") && <TakeBack document={document} />}
        </>
      ) : (
        document.editable &&
        may("edit") && (
          <Button variant="outline" asChild>
            <Link
              href={`${basePath}${DOCUMENT_KINDS[document.kind].path}/${document.id}/edit`}
            >
              <PencilIcon /> Edit
            </Link>
          </Button>
        )
      )}
      {document.status === "open" && (
        <OpenActions
          document={document}
          goesTo={goesTo}
          mayEdit={may("edit")}
          mayDelete={may("delete")}
          mayPay={mayPay}
        />
      )}
      {document.status === "closed" && !note && (
        <Convert document={document} goesTo={goesTo} />
      )}
      {document.number && (
        <Button variant="outline" onClick={() => setExporting("save")}>
          <FileDownIcon /> Export PDF
        </Button>
      )}
      {maySend && (
        <Button variant="outline" onClick={() => setExporting("send")}>
          <SendIcon /> Send
        </Button>
      )}
      {document.kind === "invoice" &&
        document.status === "open" &&
        document.settled < document.total &&
        may("add") && <RemindButton document={document} />}
      {(document.kind === "invoice" || document.kind === "bill") &&
        (document.status === "open" || document.status === "closed") && (
          <Repeat kind={document.kind} documentId={document.id} mayWrite={may("add")} />
        )}
      {(document.kind === "invoice" || document.kind === "creditNote") &&
        document.number &&
        (document.status === "open" || document.status === "closed") &&
        may("add") && <EinvoiceButton id={document.id} number={document.number} />}
      {exporting && (
        <ExportDialog
          paper={document}
          sending={exporting === "send"}
          onClose={() => setExporting(null)}
        />
      )}
    </div>
  )
}

function DraftActions({
  document,
  may,
}: {
  document: TradeDocument
  may: (doing: Action) => boolean
}) {
  const { settings, basePath } = useWorkspace()
  const { at } = settings
  const { label, path } = DOCUMENT_KINDS[document.kind]
  const name = label.toLowerCase()
  const refresh = useRefresh()
  const kind = document.kind
  // Quotes and orders of customers never need approval.
  const levels = useApprovalPreview(
    {
      kind: isApprovalKind(kind) ? kind : "bill",
      branchId: document.branchId,
      amount: document.total,
    },
    isApprovalKind(kind) && may("add")
  )
  const discard = useChange(DiscardDocumentDocument, `${label} discarded`)
  const send = useMutation({
    mutationFn: () => callApi(SubmitDocumentDocument, { at, id: document.id }),
    onSuccess: async ({ submitDocument: status }) => {
      toast.success(
        status === "approval" ? `${label} sent for approval` : `${label} issued`
      )
      await refresh()
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  return (
    <>
      {may("add") && (
        <SubmitButton
          type="button"
          size="default"
          pending={send.isPending}
          onClick={() => send.mutate()}
        >
          {levels.length > 0 ? "Send for approval" : `Issue ${name}`}
        </SubmitButton>
      )}
      {may("edit") && (
        <Button variant="outline" asChild>
          <Link href={`${basePath}${path}/${document.id}/edit`}>Edit</Link>
        </Button>
      )}
      {may("delete") && (
        <ConfirmButton
          size="default"
          label="Discard"
          title={`Discard this ${name}?`}
          description="It stays in history, but can no longer be used."
          confirmLabel={`Discard ${name}`}
          onConfirm={() => discard.mutate({ at, id: document.id })}
        />
      )}
      {may("add") && (
        <div className="mt-6 w-full empty:hidden">
          <ApprovalAhead levels={levels} />
        </div>
      )}
    </>
  )
}

function TakeBack({ document }: { document: TradeDocument }) {
  const { at } = useWorkspace().settings
  const { label } = DOCUMENT_KINDS[document.kind]
  const withdraw = useChange(
    WithdrawDocumentDocument,
    document.changeWaiting ? "Change taken back" : `${label} is a draft again`
  )
  return (
    <Button
      variant="outline"
      disabled={withdraw.isPending}
      onClick={() => withdraw.mutate({ at, kind: document.kind, id: document.id })}
    >
      {document.changeWaiting ? "Take back the change" : "Take back to change it"}
    </Button>
  )
}

function OpenActions({
  document,
  goesTo,
  mayEdit,
  mayDelete,
  mayPay,
}: {
  document: TradeDocument
  /** What this person may make from it: an invoice, order, bill or note. */
  goesTo: DocumentKind[]
  mayEdit: boolean
  mayDelete: boolean
  mayPay: boolean
}) {
  const { settings, basePath } = useWorkspace()
  const { at } = settings
  const { side, posts, label } = DOCUMENT_KINDS[document.kind]
  const name = label.toLowerCase()
  const note = isNote(document.kind)
  const [taking, setTaking] = useState(false)
  const cancel = useChange(CancelDocumentDocument, `${label} cancelled`)
  const close = useChange(CloseDocumentDocument, `${label} closed`)
  const isUntouched =
    document.settled <= document.tds &&
    document.madeFrom.length === 0 &&
    document.costs.length === 0
  const payment = PAYMENTS[side]

  return (
    <>
      {posts && !note && mayPay && document.settled < document.total && (
        <Button asChild>
          <Link
            href={`${basePath}${payment.path}/new?contact=${document.contactId}&document=${document.id}`}
          >
            {side === "sales" ? "Record money received" : "Pay this bill"}
          </Link>
        </Button>
      )}
      {document.hasGoods && mayEdit && <AddFreight document={document} />}
      {document.kind === "invoice" && mayPay && document.settled < document.total && (
        <WithoutMoney document={document} />
      )}
      {!posts && <Convert document={document} goesTo={goesTo} />}
      {posts &&
        !note &&
        goesTo.length > 0 &&
        document.lines.some((line) => line.left > 0) && (
          <Button variant="outline" onClick={() => setTaking(true)}>
            {side === "sales" ? "Credit note" : "Debit note"}
          </Button>
        )}
      {!posts && mayDelete && !movesGoods(document.kind) && (
        <Button
          variant="outline"
          disabled={close.isPending}
          onClick={() => close.mutate({ at, id: document.id })}
        >
          {document.kind === "quote" ? "Not accepted" : "Close order"}
        </Button>
      )}
      {mayDelete && (note || isUntouched) && (
        <ConfirmButton
          size="default"
          label={`Cancel ${name}`}
          title={`Cancel ${document.number}?`}
          description={
            posts || movesGoods(document.kind)
              ? "The books and the stock go back to how they were. The number stays used, and this cannot be undone."
              : "The number stays used, and this cannot be undone."
          }
          confirmLabel={`Cancel ${name}`}
          onConfirm={() => cancel.mutate({ at, id: document.id })}
        />
      )}
      {taking && <NoteDialog document={document} onClose={() => setTaking(false)} />}
    </>
  )
}

const MAKE: Partial<Record<DocumentKind, string>> = {
  invoice: "Make the invoice",
  salesOrder: "Make a sales order",
  deliveryChallan: "Send the goods first",
  goodsReceipt: "Receive the goods",
  bill: "Enter the bill",
}

/** A quote becomes a sales order or an invoice, and an order becomes a bill. */
function Convert({
  document,
  goesTo,
}: {
  document: TradeDocument
  goesTo: DocumentKind[]
}) {
  const { settings, basePath } = useWorkspace()
  const { goTo, isLeaving } = useGoTo()
  const convert = useMutation({
    mutationFn: (to: DocumentKind) =>
      callApi(ConvertDocumentDocument, { at: settings.at, id: document.id, to }),
    onSuccess: ({ convertDocument: id }, to) => {
      toast.success("Draft written. Check it, then issue it.")
      goTo(`${basePath}${DOCUMENT_KINDS[to].path}/${id}/edit`)
    },
    onError: (error) => toast.error(messageOf(error)),
  })
  const mayGoOn =
    hasParts(document.kind) && document.status === "open"
      ? document.lines.some((line) => line.left > 0)
      : document.madeFrom.length === 0
  if (!mayGoOn) return null
  return goesTo.map((next, index) => (
    <SubmitButton
      key={next}
      type="button"
      size="default"
      variant={index === 0 ? "default" : "outline"}
      pending={convert.isPending || isLeaving}
      onClick={() => convert.mutate(next)}
    >
      {MAKE[next]}
    </SubmitButton>
  ))
}
