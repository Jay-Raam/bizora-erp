import type { Metadata } from "next"
import { ItemPage } from "@/features/stock/item-page"

export const metadata: Metadata = { title: "Item" }

export default async function Page({
  params,
}: PageProps<"/o/[org]/b/[branch]/stock/items/[item]">) {
  return <ItemPage id={(await params).item} />
}
