import type { Metadata } from "next"
import { ItemList } from "@/features/stock/item-list"

export const metadata: Metadata = { title: "Items" }

export default function Page() {
  return <ItemList />
}
