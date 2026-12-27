import type { Metadata } from "next"
import { TransferList } from "@/features/stock/transfer-list"

export const metadata: Metadata = { title: "Transfers" }

export default function Page() {
  return <TransferList />
}
