import type { Metadata } from "next"
import { PaymentList } from "@/features/payments/payment-list"

export const metadata: Metadata = { title: "Payments" }

export default function Page() {
  return <PaymentList side="purchases" />
}
