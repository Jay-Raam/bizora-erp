import type { Metadata } from "next"
import { PaperSettingsPage } from "@/features/papers/paper-settings"

export const metadata: Metadata = { title: "Papers and logo" }

export default function PapersPage() {
  return <PaperSettingsPage />
}
