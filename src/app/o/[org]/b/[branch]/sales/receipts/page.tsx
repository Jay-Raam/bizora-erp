import type { Metadata } from "next"
import { PaymentList } from "@/features/payments/payment-list"

export const metadata: Metadata = { title: "Receipts" }

export default function Page() {
  return <PaymentList side="sales" />
}
