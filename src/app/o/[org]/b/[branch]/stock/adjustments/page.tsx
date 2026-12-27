import type { Metadata } from "next"
import { AdjustmentList } from "@/features/stock/adjustment-list"

export const metadata: Metadata = { title: "Stock corrections" }

export default function Page() {
  return <AdjustmentList />
}
