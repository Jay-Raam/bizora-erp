"use client"

import Link from "next/link"
import { BackLink } from "@/components/common/back-link"
import { ConfirmButton } from "@/components/common/confirm-button"
import { Facts } from "@/components/common/facts"
import { LoadError } from "@/components/common/load-error"
import { NoAccess } from "@/components/common/no-access"
import { PageHeader } from "@/components/common/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { RecordHistory } from "@/features/history/record-history"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  CancelDeductionDocument,
  CancelExtraCostDocument,
  DocumentDocument,
  type DocumentQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate } from "@/shared/dates"
import { formatRate } from "@/shared/gst"
import { stateName } from "@/shared/india"
import { formatMoney, formatQuantity } from "@/shared/money"
import { TDS_KINDS } from "@/shared/tds"
import { DEDUCTION_LABELS, type DeductionKind } from "@/shared/trade/deduction"
import {
  DOCUMENT_KINDS,
  isNote,
  PARTY,
  type DocumentKind,
} from "@/shared/trade/document-kinds"
import { hasParts } from "@/shared/trade/order-parts"
import { CreditsPanel } from "./credits-panel"
import { RecordApproval } from "@/features/approvals/record-approval"
import { isApprovalKind } from "@/shared/approvals/approval.schema"
import { DocumentActions } from "./document-actions"
import { DocumentExtras } from "./document-extras"
import { DocumentStatusBadge, DueDate } from "./document-status"
import { PAYMENTS } from "./kinds"

export type TradeDocument = DocumentQuery["document"]

export function DocumentPage({ kind, id }: { kind: DocumentKind; id: string }) {
  const { settings, basePath } = useWorkspace()
  const { plural, path } = DOCUMENT_KINDS[kind]
  const allowed = settings.can(`${kind}.view`)
  const query = useApi(DocumentDocument, { at: settings.at, id }, { enabled: allowed })
  if (!allowed) return <NoAccess what={plural.toLowerCase()} />
  if (query.isPending) return <Skeleton className="h-96 max-w-5xl" />
  if (query.isError)
    return <LoadError error={query.error} onRetry={() => query.refetch()} />
  const { document } = query.data

  return (
    <div className="flex max-w-5xl flex-col gap-8">
      <div>
        <BackLink href={`${basePath}${path}`}>{plural}</BackLink>
        <PageHeader
          title={document.contact}
          description={`${document.number ?? "No number yet"}, ${document.branch}`}
        >
          <DocumentStatusBadge document={document} />
        </PageHeader>
      </div>
      <Headline document={document} />
      <DocumentActions document={document} />
      {isApprovalKind(document.kind) && (
        <RecordApproval kind={document.kind} id={document.id} />
      )}
      <Details document={document} />
      <Lines document={document} />
      <CreditsPanel document={document} />
      <Costs document={document} />
      <Money document={document} />
      <DocumentExtras document={document} />
      <RecordHistory entityType={document.kind} entityId={document.id} />
    </div>
  )
}

/** The one amount this page is about. */
function Headline({ document }: { document: TradeDocument }) {
  const { kind, total, settled, status } = document
  const { side, posts } = DOCUMENT_KINDS[kind]
  const open = total - settled
  const [label, amount] =
    !posts || status !== "open"
      ? ["Total", total]
      : isNote(kind)
        ? ["Not used yet", open]
        : [side === "sales" ? "Still to receive" : "Still to pay", open]
  return (
    <div>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-4xl font-semibold tracking-tight">{formatMoney(amount)}</p>
      {amount !== total && (
        <p className="mt-1 text-sm text-muted-foreground">of {formatMoney(total)}</p>
      )}
    </div>
  )
}

function Details({ document }: { document: TradeDocument }) {
  const { side, posts } = DOCUMENT_KINDS[document.kind]
  const { basePath } = useWorkspace()
  const party = PARTY[side]
  return (
    <Facts
      facts={[
        {
          label: party.one,
          value: (
            <Link
              href={`${basePath}${party.path}/${document.contactId}`}
              className="underline underline-offset-4"
            >
              {document.contact}
            </Link>
          ),
        },
        { label: "Date", value: formatDate(document.date) },
        {
          label: posts
            ? "To be paid by"
            : document.kind === "deliveryChallan"
              ? "Invoice by"
              : "Until",
          value: isNote(document.kind) ? null : <DueDate document={document} />,
        },
        { label: "Ship to", value: document.shipTo },
        { label: "Place of supply", value: stateName(document.placeOfSupply) },
        {
          label: side === "sales" ? "Customer's order number" : "Vendor's number",
          value: document.reference,
        },
        { label: "Self invoice", value: document.selfNumber },
        {
          label: "Reverse charge",
          value: document.reverseCharge ? "Yes, we pay the GST" : null,
        },
        { label: "TDS", value: describeTds(document) },
        {
          label: "Goods",
          value: isNote(document.kind)
            ? document.returnsStock
              ? "Came back into stock"
              : "Not returned"
            : null,
        },
        { label: "Written by", value: document.createdBy },
        { label: isNote(document.kind) ? "Reason" : "Note", value: document.notes },
        ...(document.source
          ? [
              {
                label: isNote(document.kind) ? "For" : "Made from",
                value: <DocumentLink link={document.source} />,
              },
            ]
          : []),
      ]}
    />
  )
}

function describeTds({ tdsKind, tds }: TradeDocument) {
  if (!tdsKind) return null
  const { label } = TDS_KINDS[tdsKind]
  return tds > 0 ? label : `${label}, below the limit`
}

function DocumentLink({ link }: { link: Pick<TradeDocument, "id" | "kind" | "number"> }) {
  const { basePath } = useWorkspace()
  const { label, path } = DOCUMENT_KINDS[link.kind]
  return (
    <Link
      href={`${basePath}${path}/${link.id}`}
      className="font-medium underline underline-offset-4"
    >
      {label} {link.number ?? "(draft)"}
    </Link>
  )
}

function Lines({ document }: { document: TradeDocument }) {
  const taxes = [
    { label: "CGST", value: document.cgst },
    { label: "SGST", value: document.sgst },
    { label: "IGST", value: document.igst },
  ].filter((tax) => tax.value > 0)
  return (
    <section>
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Item</TableHead>
            <TableHead className="text-right">Quantity</TableHead>
            <TableHead className="hidden text-right sm:table-cell">Rate</TableHead>
            <TableHead className="hidden text-right sm:table-cell">GST</TableHead>
            <TableHead className="text-right">Amount</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {document.lines.map((line) => (
            <TableRow key={line.id} className="hover:bg-transparent">
              <TableCell className="whitespace-normal">
                {line.description}
                <span className="block text-xs text-muted-foreground">
                  {[
                    line.hsn && `HSN ${line.hsn}`,
                    line.account,
                    // Before it is issued, only what was typed is known.
                    (line.moved || line.batch) && `batch ${line.moved || line.batch}`,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </TableCell>
              <TableCell className="text-right">
                {formatQuantity(line.quantity)} {line.unit}
                {line.pieces && (
                  <span className="block text-xs text-muted-foreground">
                    {line.pieces}
                  </span>
                )}
                {hasParts(document.kind) &&
                  document.status === "open" &&
                  line.left < line.quantity && (
                    <span className="block text-xs text-muted-foreground">
                      {line.left === 0
                        ? "nothing left"
                        : `${formatQuantity(line.left)} left`}
                    </span>
                  )}
              </TableCell>
              <TableCell className="hidden text-right sm:table-cell">
                {formatMoney(line.rate)}
                {line.discount > 0 && (
                  <span className="block text-xs text-muted-foreground">
                    less {formatRate(line.discount)}
                  </span>
                )}
              </TableCell>
              <TableCell className="hidden text-right sm:table-cell">
                {formatRate(line.gstRate)}
              </TableCell>
              <TableCell className="text-right">{formatMoney(line.taxable)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <dl className="mt-4 ml-auto grid w-full max-w-72 gap-2 text-sm">
        {[{ label: "Before tax", value: document.taxable }, ...taxes].map((row) => (
          <div key={row.label} className="flex justify-between">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd>{formatMoney(row.value)}</dd>
          </div>
        ))}
        <div className="flex justify-between border-t pt-2 text-base font-semibold">
          <dt>Total</dt>
          <dd>{formatMoney(document.total)}</dd>
        </div>
        {document.tds > 0 && (
          <>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">
                TDS, {formatRate(document.tdsRate)} of {formatMoney(document.tdsBase)}
              </dt>
              <dd>- {formatMoney(document.tds)}</dd>
            </div>
            <div className="flex justify-between font-medium">
              <dt>Goes to the vendor</dt>
              <dd>{formatMoney(document.total - document.tds)}</dd>
            </div>
          </>
        )}
      </dl>
    </section>
  )
}

/** Payments and notes used here, and documents made from this one. */
/** Freight in the cost of these goods, or given to others from here. */
function Costs({ document }: { document: TradeDocument }) {
  const { settings, branches, basePath } = useWorkspace()
  const takeBack = useChange(CancelExtraCostDocument, "Taken back")
  const slug = branches.find((branch) => branch.id === document.branchId)?.slug
  const may = slug !== undefined && settings.can("bill.delete", slug)
  if (document.costs.length === 0) return null
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">
        Freight in the cost of goods
      </h2>
      <ul className="flex flex-col divide-y border-y text-sm">
        {document.costs.map((cost) => {
          const text = `${cost.isHere ? "" : "To the goods of "}${cost.label}`
          return (
            <li key={cost.id} className="flex items-center justify-between gap-4 py-3">
              <span>
                {cost.otherId && cost.otherId !== document.id ? (
                  <Link
                    href={`${basePath}${DOCUMENT_KINDS.bill.path}/${cost.otherId}`}
                    className="font-medium underline-offset-4 hover:underline"
                  >
                    {text}
                  </Link>
                ) : (
                  text
                )}
                <span className="block text-muted-foreground">
                  {formatDate(cost.date)}
                </span>
              </span>
              <span className="flex items-center gap-2">
                {formatMoney(cost.amount)}
                {may && (
                  <ConfirmButton
                    label="Take back"
                    title="Take this out of the cost of goods?"
                    description="It becomes an expense again. What was sold meanwhile gives its part back too."
                    confirmLabel="Take it back"
                    disabled={takeBack.isPending}
                    onConfirm={() => takeBack.mutate({ at: settings.at, id: cost.id })}
                  />
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** A part that was closed without money, with a way back. */
function Deduction({
  document,
  entry,
  kind,
}: {
  document: TradeDocument
  entry: TradeDocument["settledBy"][number]
  kind: DeductionKind
}) {
  const { settings, branches } = useWorkspace()
  const cancel = useChange(CancelDeductionDocument, "The invoice is open again")
  const slug = branches.find((branch) => branch.id === document.branchId)?.slug
  const may =
    slug !== undefined &&
    settings.can(kind === "badDebt" ? "payment.approve" : "receipt.delete", slug)
  return (
    <li className="flex items-center justify-between gap-4 py-3">
      <span>
        {DEDUCTION_LABELS[kind]}, {formatDate(entry.date)}
      </span>
      <span className="flex items-center gap-2">
        {formatMoney(entry.amount)}
        {may && (
          <ConfirmButton
            label="Cancel"
            title="Open this part of the invoice again?"
            description={
              kind === "badDebt"
                ? "For a customer who pays after all. An opposite entry goes into the books. Then record the money."
                : "For TDS that was entered by mistake. An opposite entry goes into the books."
            }
            confirmLabel="Open it again"
            disabled={cancel.isPending}
            onConfirm={() => cancel.mutate({ at: settings.at, id: entry.linkId })}
          />
        )}
      </span>
    </li>
  )
}

function Money({ document }: { document: TradeDocument }) {
  const { basePath } = useWorkspace()
  const { side } = DOCUMENT_KINDS[document.kind]
  if (document.settledBy.length + document.madeFrom.length === 0) return null
  return (
    <section>
      <h2 className="mb-2 text-lg font-semibold tracking-tight">Connected to this</h2>
      <ul className="flex flex-col divide-y border-y text-sm">
        {document.settledBy.map((entry) => {
          if (entry.type === "tds" || entry.type === "badDebt")
            return (
              <Deduction
                key={entry.id}
                document={document}
                entry={entry}
                kind={entry.type}
              />
            )
          const isPayment = entry.type === "payment"
          const href = isPayment
            ? `${PAYMENTS[side].path}?open=${entry.linkId}`
            : `${DOCUMENT_KINDS[entry.type as DocumentKind].path}/${entry.linkId}`
          const label = isPayment
            ? PAYMENTS[side].label
            : DOCUMENT_KINDS[entry.type as DocumentKind].label
          return (
            <li key={entry.id} className="flex justify-between gap-4 py-3">
              <Link
                href={`${basePath}${href}`}
                className="font-medium underline-offset-4 hover:underline"
              >
                {label} {entry.number}, {formatDate(entry.date)}
              </Link>
              <span>{formatMoney(entry.amount)}</span>
            </li>
          )
        })}
        {document.madeFrom
          .filter((link) => !document.settledBy.some((entry) => entry.linkId === link.id))
          .map((link) => (
            <li key={link.id} className="flex justify-between gap-4 py-3">
              <DocumentLink link={link} />
              <span>{formatMoney(link.total)}</span>
            </li>
          ))}
      </ul>
    </section>
  )
}
