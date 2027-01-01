import type { Metadata } from "next"
import { PriceLists } from "@/features/price-lists/price-lists"

export const metadata: Metadata = { title: "Price lists" }

export default function Page() {
  return <PriceLists />
}
