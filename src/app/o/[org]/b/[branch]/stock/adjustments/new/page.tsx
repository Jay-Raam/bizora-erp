import type { Metadata } from "next"
import { AdjustmentForm } from "@/features/stock/adjustment-form"

export const metadata: Metadata = { title: "Correct stock" }

export default function Page() {
  return <AdjustmentForm />
}
