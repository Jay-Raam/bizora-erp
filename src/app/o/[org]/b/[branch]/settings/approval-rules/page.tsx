import type { Metadata } from "next"
import { ApprovalRulesSettings } from "@/features/settings/approval-rules-settings"

export const metadata: Metadata = { title: "Approval rules" }

export default function Page() {
  return <ApprovalRulesSettings />
}
