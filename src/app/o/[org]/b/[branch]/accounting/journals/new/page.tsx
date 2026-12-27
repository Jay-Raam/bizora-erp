import type { Metadata } from "next"
import { JournalEditor } from "@/features/accounting/journal-form"

export const metadata: Metadata = { title: "New journal" }

export default function Page() {
  return <JournalEditor />
}
