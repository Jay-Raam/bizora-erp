import type { Metadata } from "next"
import { AssetList } from "@/features/assets/asset-list"

export const metadata: Metadata = { title: "Fixed assets" }

export default function Page() {
  return <AssetList />
}
