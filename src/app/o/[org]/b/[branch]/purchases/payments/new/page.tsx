import type { Metadata } from "next"
import { PaymentEditor } from "@/features/payments/payment-form"

export const metadata: Metadata = { title: "Record a payment" }

export default async function Page({
  searchParams,
}: PageProps<"/o/[org]/b/[branch]/purchases/payments/new">) {
  const { contact, document } = await searchParams
  return (
    <PaymentEditor
      side="purchases"
      contactId={typeof contact === "string" ? contact : undefined}
      documentId={typeof document === "string" ? document : undefined}
    />
  )
}
