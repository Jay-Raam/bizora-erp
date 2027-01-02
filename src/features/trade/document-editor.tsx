"use client"

import Link from "next/link"
import { zodResolver } from "@hookform/resolvers/zod"
import { FormProvider, useForm } from "react-hook-form"
import { toast } from "sonner"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { TextField } from "@/components/common/text-field"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  ContactDocument,
  DocumentDocument,
  EditDocumentDocument,
  ItemsDocument,
  SaveDocumentDocument,
  SubmitDocumentDocument,
  type DocumentQuery,
} from "@/graphql/generated/graphql"
import { callApi, messageOf } from "@/lib/api"
import { showFormError } from "@/lib/form-errors"
import { useApi } from "@/lib/use-api"
import { onlyByButton } from "@/lib/only-by-button"
import { useRefresh } from "@/lib/use-change"
import { useGoTo } from "@/lib/use-go-to"
import { addDays, todayInIndia } from "@/shared/dates"
import { formatQuantity, toRupeesText } from "@/shared/money"
import { rightFor } from "@/shared/permissions"
import type { TdsKind } from "@/shared/tds"
import { DOCUMENT_KINDS, type DocumentKind } from "@/shared/trade/document-kinds"
import {
  documentFormSchema,
  type DocumentFormInput,
  type DocumentValues,
  type PickedRecord,
} from "@/shared/trade/document.schema"
import { DocumentFields } from "./document-fields"
import type { EditLevel } from "./locked"
import { DocumentLines, EMPTY_ITEM, BATCH_ON } from "./document-lines"
import { hasParts } from "@/shared/trade/order-parts"
import { ONE } from "@/shared/trade/units"
import { DocumentTotals } from "./document-totals"

type Draft = DocumentQuery["document"]

/** Loads the draft, or the customer the page was opened for, and then shows the form. */
export function DocumentEditor({
  kind,
  documentId,
  contactId,
}: {
  kind: DocumentKind
  documentId?: string
  contactId?: string
}) {
  const { settings } = useWorkspace()
  const { at, can } = settings
  const { plural } = DOCUMENT_KINDS[kind]
  const allowed = can(rightFor(kind, documentId ? "edit" : "add") ?? "invoice.edit")
  const draft = useApi(
    DocumentDocument,
    { at, id: documentId ?? "" },
    { enabled: allowed && documentId !== undefined }
  )
  const contact = useApi(
    ContactDocument,
    { at, id: contactId ?? "" },
    { enabled: allowed && contactId !== undefined }
  )
  if (!allowed) return <NoAccess what={`${plural.toLowerCase()} for writing`} />
  for (const [query, needed] of [
    [draft, documentId],
    [contact, contactId],
  ] as const) {
    if (!needed) continue
    if (query.isError)
      return <LoadError error={query.error} onRetry={() => query.refetch()} />
    if (query.isPending) return <Skeleton className="h-96" />
  }
  const issued = draft.data && draft.data.document.status !== "draft"
  if (issued && (!draft.data.document.editable || draft.data.document.changeWaiting))
    return (
      <p className="text-sm text-muted-foreground">
        {draft.data.document.changeWaiting
          ? "A change to this is already waiting for approval."
          : "This can no longer be changed."}
      </p>
    )
  return (
    <DocumentForm
      kind={kind}
      draft={draft.data?.document ?? null}
      contact={contact.data?.contact ?? null}
    />
  )
}

function DocumentForm({
  kind,
  draft,
  contact,
}: {
  kind: DocumentKind
  draft: Draft | null
  contact:
    | (PickedRecord & {
        termsDays: number
        stateCode: string
        tdsKind: TdsKind | null
      })
    | null
}) {
  const { settings, basePath, branch, openBranches } = useWorkspace()
  const { at } = settings
  const { side, label, path } = DOCUMENT_KINDS[kind]
  const { goTo, isLeaving } = useGoTo()
  const refresh = useRefresh()
  const branches = openBranches.filter((entry) =>
    settings.can(rightFor(kind, draft ? "edit" : "add") ?? "invoice.edit", entry.slug)
  )
  const today = todayInIndia()
  // An issued order or bill is changed in place, with some of it locked.
  const level =
    draft && draft.status !== "draft" ? (draft.editable as EditLevel) : undefined

  const form = useForm<DocumentFormInput, unknown, DocumentValues>({
    resolver: zodResolver(documentFormSchema),
    defaultValues: draft
      ? fromDraft(draft)
      : {
          branchId: branch?.id ?? (branches.length === 1 ? branches[0].id : ""),
          contact: contact && { id: contact.id, name: contact.name },
          date: today,
          dueDate: addDays(today, contact?.termsDays ?? 30),
          placeOfSupply:
            contact?.stateCode ?? branch?.stateCode ?? branches[0]?.stateCode ?? "",
          reference: "",
          reverseCharge: false,
          notes: "",
          shipToId: "",
          tdsKind: contact?.tdsKind ?? "",
          lines: [EMPTY_ITEM],
        },
  })
  const { errors, isSubmitting } = form.formState

  const hasMoved =
    draft?.source?.kind === "deliveryChallan" || draft?.source?.kind === "goodsReceipt"

  /** Goods with batches cannot come in without a number. Better said here than after saving. */
  async function isBatchMissing(lines: DocumentValues["lines"]): Promise<boolean> {
    const open = lines.flatMap((line) => (line.itemId && !line.batch ? line.itemId : []))
    if (BATCH_ON[kind] !== "in" || hasMoved || open.length === 0) return false
    const { items } = await callApi(ItemsDocument, {
      at,
      on: today,
      ids: [...new Set(open)],
      first: 100,
    })
    const withBatches = new Set(
      items.rows.flatMap((item) => (item.tracksBatches ? item.id : []))
    )
    const missing = lines.flatMap((line, index) =>
      line.itemId && !line.batch && withBatches.has(line.itemId) ? index : []
    )
    for (const index of missing)
      form.setError(`lines.${index}.batch`, { message: "Enter the batch number." })
    if (missing.length > 0) document.getElementById(`batch-${missing[0]}`)?.focus()
    return missing.length > 0
  }

  function save(andSend: boolean) {
    return form.handleSubmit(async (values) => {
      try {
        // A draft may wait for it. What counts at once may not.
        if ((andSend || level) && (await isBatchMissing(values.lines))) return
        if (level) {
          const { editDocument: waits } = await callApi(EditDocumentDocument, {
            at,
            id: draft!.id,
            values,
          })
          toast.success(waits ? "Change sent for approval" : "Changes saved")
          goTo(`${basePath}${path}/${draft!.id}`)
          await refresh()
          return
        }
        const { saveDocument: id } = await callApi(SaveDocumentDocument, {
          at,
          kind,
          id: draft?.id ?? null,
          values,
        })
        if (andSend) await send(id)
        else toast.success("Draft saved")
        // Shown by its own address from now on, so a problem with sending cannot save it twice.
        goTo(`${basePath}${path}/${id}`)
        await refresh()
      } catch (error) {
        showFormError(form, error)
      }
    })
  }

  async function send(id: string) {
    try {
      const { submitDocument: status } = await callApi(SubmitDocumentDocument, { at, id })
      toast.success(
        status === "approval" ? `${label} sent for approval` : `${label} issued`
      )
    } catch (error) {
      toast.error(`Saved as a draft. ${messageOf(error)}`)
    }
  }

  return (
    <FormProvider {...form}>
      <form
        onKeyDown={onlyByButton}
        noValidate
        onSubmit={save(true)}
        className="flex flex-col gap-6"
      >
        <PageHeader
          title={draft ? `Edit ${label.toLowerCase()}` : `New ${label.toLowerCase()}`}
          description={
            level
              ? `${draft!.number} keeps its number. ${draft!.editWhy}`.trim()
              : "It gets its number when it is issued."
          }
        >
          <Button type="button" variant="ghost" asChild>
            <Link href={`${basePath}${path}${draft ? `/${draft.id}` : ""}`}>Cancel</Link>
          </Button>
        </PageHeader>
        <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="flex min-w-0 flex-col gap-8">
            <DocumentFields kind={kind} branches={branches} level={level} />
            <DocumentLines
              kind={kind}
              level={level}
              // Its goods have left already, so what is there now does not matter.
              hasMoved={hasMoved}
              isPart={
                level === undefined &&
                draft?.source != null &&
                hasParts(draft.source.kind)
              }
            />
            <TextField
              label={side === "sales" ? "Note for the customer" : "Note"}
              registration={form.register("notes")}
              error={errors.notes}
            />
          </div>
          <DocumentTotals
            kind={kind}
            pending={isSubmitting || isLeaving}
            problem={errors.root?.message}
            onSaveDraft={save(false)}
            change={level !== undefined}
          />
        </div>
      </form>
    </FormProvider>
  )
}

function fromDraft(draft: Draft): DocumentFormInput {
  const { branchId, date, dueDate, placeOfSupply, reference, reverseCharge, notes } =
    draft
  return {
    branchId,
    date,
    dueDate,
    placeOfSupply,
    shipToId: draft.shipToId ?? "",
    tdsKind: draft.tdsKind ?? "",
    reference,
    reverseCharge,
    notes,
    contact: { id: draft.contactId, name: draft.contact },
    lines: draft.lines.map((line) => ({
      type: line.itemId ? "item" : "other",
      item: line.itemId ? { id: line.itemId, name: line.description } : null,
      accountId: line.accountId ?? "",
      // The server fills an item's own name in again.
      description: line.itemId ? "" : line.description,
      hsn: line.hsn,
      quantity: formatQuantity(line.quantity),
      unit: line.perUnit === ONE ? "" : line.unit,
      rate: toRupeesText(line.rate),
      discount: line.discount === 0 ? "" : String(line.discount / 100),
      gstRate: String(line.gstRate),
      batch: line.batch,
      expiresOn: line.expiresOn ?? "",
    })),
  }
}
