import type { Metadata } from "next"
import { BatchList } from "@/features/stock/batch-list"

export const metadata: Metadata = { title: "Batches" }

export default function Page() {
  return <BatchList />
}
