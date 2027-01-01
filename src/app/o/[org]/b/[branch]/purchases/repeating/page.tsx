import type { Metadata } from "next"
import { RecurringList } from "@/features/recurring/recurring-list"

export const metadata: Metadata = { title: "Repeating bills" }

export default function Page() {
  return <RecurringList kind="bill" />
}
