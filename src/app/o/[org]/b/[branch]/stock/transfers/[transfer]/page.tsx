import type { Metadata } from "next"
import { TransferPage } from "@/features/stock/transfer-page"

export const metadata: Metadata = { title: "Transfer" }

export default async function Page({
  params,
}: PageProps<"/o/[org]/b/[branch]/stock/transfers/[transfer]">) {
  return <TransferPage id={(await params).transfer} />
}
