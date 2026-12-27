import type { Metadata } from "next"
import { JournalList } from "@/features/accounting/journal-list"

export const metadata: Metadata = { title: "Journals" }

export default function Page() {
  return <JournalList />
}
