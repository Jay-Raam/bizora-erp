import type { Metadata } from "next"
import { TransferForm } from "@/features/stock/transfer-form"

export const metadata: Metadata = { title: "Send goods" }

export default function Page() {
  return <TransferForm />
}
