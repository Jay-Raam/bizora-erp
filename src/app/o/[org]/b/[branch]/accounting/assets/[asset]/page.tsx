import type { Metadata } from "next"
import { AssetPage } from "@/features/assets/asset-page"

export const metadata: Metadata = { title: "Fixed asset" }

export default async function Page({
  params,
}: PageProps<"/o/[org]/b/[branch]/accounting/assets/[asset]">) {
  return <AssetPage id={(await params).asset} />
}
