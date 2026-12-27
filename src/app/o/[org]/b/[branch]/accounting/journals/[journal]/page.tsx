import type { Metadata } from "next"
import { JournalDetail } from "@/features/accounting/journal-detail"

export const metadata: Metadata = { title: "Journal" }

export default async function Page({
  params,
}: PageProps<"/o/[org]/b/[branch]/accounting/journals/[journal]">) {
  return <JournalDetail journalId={(await params).journal} />
}
