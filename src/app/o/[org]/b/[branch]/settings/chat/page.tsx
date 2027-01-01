import type { Metadata } from "next"
import { ChatRulesSettings } from "@/features/settings/chat-rules-settings"

export const metadata: Metadata = { title: "Chat rules" }

export default function ChatRulesPage() {
  return <ChatRulesSettings />
}
