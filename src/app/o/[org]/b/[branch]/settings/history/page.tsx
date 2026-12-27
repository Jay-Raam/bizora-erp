import type { Metadata } from "next"
import { HistorySettings } from "@/features/settings/history-settings"

export const metadata: Metadata = { title: "History" }

export default function HistorySettingsPage() {
  return <HistorySettings />
}
