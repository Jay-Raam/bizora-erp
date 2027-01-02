"use client"

import Link from "next/link"
import { ConfirmButton } from "@/components/common/confirm-button"
import { Facts } from "@/components/common/facts"
import { LoadError } from "@/components/common/load-error"
import { Button } from "@/components/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { Skeleton } from "@/components/ui/skeleton"
import { PAYMENTS } from "@/features/trade/kinds"
import { RecordApproval } from "@/features/approvals/record-approval"
import { useWorkspace } from "@/features/workspace/workspace-context"
import {
  CancelPaymentDocument,
  PaymentDocument,
  WithdrawPaymentDocument,
  type PaymentQuery,
} from "@/graphql/generated/graphql"
import { useApi } from "@/lib/use-api"
import { useChange } from "@/lib/use-change"
import { formatDate } from "@/shared/dates"
import { formatMoney } from "@/shared/money"
import { DOCUMENT_KINDS, type Side } from "@/shared/trade/document-kinds"
import { PaymentStatusBadge } from "./payment-list"
import { Refunds } from "./refunds"

type Payment = PaymentQuery["payment"]

export function PaymentSheet({
  side,
  id,
  onClose,
}: {
  side: Side
  id: string
  onClose: () => void
}) {
  const { at } = useWorkspace().settings
  const query = useApi(PaymentDocument, { at, id })
  const payment = query.data?.payment
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="text-lg">{payment?.contact ?? "Payment"}</SheetTitle>
          <SheetDescription>
            {payment
              ? `${payment.number ?? "No number yet"}, ${formatDate(payment.date)}`
              : "Loading"}
          </SheetDescription>
        </SheetHeader>
        <div className="flex flex-1 flex-col gap-6 overflow-y-auto px-4">
          {query.isPending && <Skeleton className="h-48" />}
          {query.isError && (
            <LoadError error={query.error} onRetry={() => query.refetch()} />
          )}
          {payment && <Body side={side} payment={payment} />}
        </div>
        {payment && (
          <SheetFooter>
            <Actions side={side} payment={payment} />
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  )
}

function Body({ side, payment }: { side: Side; payment: Payment }) {
  const { basePath } = useWorkspace()
  const { path, label } = DOCUMENT_KINDS[side === "sales" ? "invoice" : "bill"]
  return (
    <>
      <div className="flex items-center gap-3">
        <p className="text-3xl font-semibold tracking-tight">
          {formatMoney(payment.amount)}
        </p>
        <PaymentStatusBadge status={payment.status} />
      </div>
      <Facts
        className="sm:grid-cols-2"
        facts={[
          { label: "Account", value: payment.account },
          { label: "Branch", value: payment.branch },
          { label: "Reference", value: payment.reference },
          { label: "Recorded by", value: payment.createdBy },
          {
            label: "TDS held back",
            value: payment.tds > 0 ? formatMoney(payment.tds) : null,
          },
          {
            label: "Not used yet",
            value:
              payment.status === "posted" && payment.used < payment.amount
                ? formatMoney(payment.amount - payment.used)
                : null,
          },
        ]}
      />
      {payment.usedFor.length > 0 && (
        <ul className="flex flex-col divide-y border-y text-sm">
          {payment.usedFor.map((entry) => (
            <li key={entry.id} className="flex justify-between gap-4 py-3">
              <Link
                href={`${basePath}${path}/${entry.documentId}`}
                className="font-medium underline-offset-4 hover:underline"
              >
                {label} {entry.number}
              </Link>
              <span className={entry.undone ? "text-muted-foreground line-through" : ""}>
                {formatMoney(entry.amount)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <Refunds side={side} payment={payment} />
      {side === "purchases" && <RecordApproval kind="payment" id={payment.id} />}
    </>
  )
}

function Actions({ side, payment }: { side: Side; payment: Payment }) {
  const { settings, branches } = useWorkspace()
  const { at } = settings
  const cancel = useChange(CancelPaymentDocument, "Payment cancelled")
  const withdraw = useChange(WithdrawPaymentDocument, "Payment taken back")
  const slug = branches.find((branch) => branch.name === payment.branch)?.slug
  const { page } = PAYMENTS[side]
  if (!slug) return null
  if (payment.status === "approval" && !settings.can(`${page}.add`, slug)) return null
  if (payment.status !== "approval" && !settings.can(`${page}.delete`, slug)) return null
  if (payment.status === "approval")
    return (
      <Button
        variant="outline"
        disabled={withdraw.isPending}
        onClick={() => withdraw.mutate({ at, id: payment.id })}
      >
        Take back
      </Button>
    )
  if (payment.status !== "posted") return null
  return (
    <ConfirmButton
      size="default"
      variant="outline"
      label="Cancel this payment"
      title={`Cancel ${payment.number}?`}
      description="For a payment that bounced or was entered by mistake. What it paid for opens again. This cannot be undone."
      confirmLabel="Cancel payment"
      onConfirm={() => cancel.mutate({ at, id: payment.id })}
    />
  )
}
