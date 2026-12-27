import type { Metadata } from "next"
import { JournalEditor } from "@/features/accounting/journal-form"

export const metadata: Metadata = { title: "Edit journal" }

export default async function Page({
  params,
}: PageProps<"/o/[org]/b/[branch]/accounting/journals/[journal]/edit">) {
  return <JournalEditor journalId={(await params).journal} />
}
