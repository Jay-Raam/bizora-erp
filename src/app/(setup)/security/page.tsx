import type { Metadata } from "next"
import { SecurityScreen } from "@/features/security/security-screen"
import { requireSession } from "@/server/http/session"

export const metadata: Metadata = { title: "Your security" }

export default async function SecurityPage({ searchParams }: PageProps<"/security">) {
  await requireSession()
  return <SecurityScreen needed={(await searchParams).needed === "1"} />
}
