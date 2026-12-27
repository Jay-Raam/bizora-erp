import type { Metadata } from "next"
import { PaymentEditor } from "@/features/payments/payment-form"

export const metadata: Metadata = { title: "Record money received" }

export default async function Page({
  searchParams,
}: PageProps<"/o/[org]/b/[branch]/sales/receipts/new">) {
  const { contact, document } = await searchParams
  return (
    <PaymentEditor
      side="sales"
      contactId={typeof contact === "string" ? contact : undefined}
      documentId={typeof document === "string" ? document : undefined}
    />
  )
}
