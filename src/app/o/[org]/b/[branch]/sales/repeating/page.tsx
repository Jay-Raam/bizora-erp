import type { Metadata } from "next"
import { RecurringList } from "@/features/recurring/recurring-list"

export const metadata: Metadata = { title: "Repeating invoices" }

export default function Page() {
  return <RecurringList kind="invoice" />
}
