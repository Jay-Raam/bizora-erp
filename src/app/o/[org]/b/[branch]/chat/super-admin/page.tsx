import type { Metadata } from "next"
import { SuperAdminScreen } from "@/features/chat/super-admin-screen"

export const metadata: Metadata = { title: "Super admin access to chat" }

export default function SuperAdminPage() {
  return <SuperAdminScreen />
}
