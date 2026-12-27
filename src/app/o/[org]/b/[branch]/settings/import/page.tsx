import type { Metadata } from "next"
import { ImportScreen } from "@/features/imports/import-screen"

export const metadata: Metadata = { title: "Import data" }

export default function Page() {
  return <ImportScreen />
}
