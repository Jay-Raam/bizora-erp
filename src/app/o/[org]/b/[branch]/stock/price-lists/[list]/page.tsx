import type { Metadata } from "next"
import { PriceListPage } from "@/features/price-lists/price-list-page"

export const metadata: Metadata = { title: "Price list" }

export default async function Page({
  params,
}: PageProps<"/o/[org]/b/[branch]/stock/price-lists/[list]">) {
  return <PriceListPage id={(await params).list} />
}
